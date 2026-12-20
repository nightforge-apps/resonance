use crate::audio::engine::{Command, Engine};
use std::collections::VecDeque;
use std::sync::{atomic::Ordering, Arc};
use std::time::{Duration, Instant};
use windows::core::{Interface, Result};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSessionManager as MediaSessions,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlaybackStatus,
};
use windows::Win32::Foundation::S_OK;
use windows::Win32::Media::Audio::{
    eRender, Endpoints::IAudioMeterInformation, IAudioSessionControl, IAudioSessionControl2,
    IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator,
    DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};

// Read only session levels. Browsers often keep their session open after a video stops.
fn audible(session: IAudioSessionControl) -> Result<bool> {
    unsafe {
        let info: IAudioSessionControl2 = session.cast()?;
        if info.GetProcessId()? == std::process::id() || info.IsSystemSoundsSession() == S_OK {
            return Ok(false);
        }
        let volume: ISimpleAudioVolume = session.cast()?;
        let meter: IAudioMeterInformation = session.cast()?;
        Ok(!volume.GetMute()?.as_bool() && volume.GetMasterVolume()? * meter.GetPeakValue()? > 0.0001)
    }
}

fn outputs() -> Result<Vec<IAudioSessionManager2>> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let list = devices.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
        Ok((0..list.GetCount()?)
            .filter_map(|i| list.Item(i).ok()?.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None).ok())
            .collect())
    }
}

fn playing(manager: &IAudioSessionManager2) -> Result<bool> {
    unsafe {
        let sessions = manager.GetSessionEnumerator()?;
        Ok((0..sessions.GetCount()?).any(|i| sessions.GetSession(i).and_then(audible).unwrap_or(false)))
    }
}

/// Undertone's own media session: its app ID, or its exe or package name.
fn is_own(app_id: &str) -> bool {
    let id = app_id.to_lowercase();
    id.contains("resonance") || id.contains("undertone")
}

/// Another app tells Windows it's playing media. Browsers do this for videos and songs, but not
/// for short sounds such as message alerts or chess moves.
fn media_playing(sessions: &MediaSessions) -> Result<bool> {
    let playing = |s: &windows::Media::Control::GlobalSystemMediaTransportControlsSession| -> Result<bool> {
        Ok(s.GetPlaybackInfo()?.PlaybackStatus()? == PlaybackStatus::Playing
            && !is_own(&s.SourceAppUserModelId()?.to_string()))
    };
    Ok(sessions.GetSessions()?.into_iter().any(|s| playing(&s).unwrap_or(false)))
}

/// What other apps are doing in one 200 ms sample.
#[derive(Clone, Copy, PartialEq)]
enum Sound {
    Quiet,
    /// Audible, but no app reports media: an alert, a game, a call, or a player Windows can't see.
    Other,
    Media,
}

/// One second of media pauses.
const MEDIA_SAMPLES: usize = 5;
/// Other sound has to fill most of four seconds, which alerts and game effects don't.
const OTHER_SAMPLES: usize = 20;
const OTHER_LOUD: usize = 16;
/// Two seconds without media, and at most a few stray sounds, resumes.
const QUIET_SAMPLES: usize = 10;
const QUIET_LOUD: usize = 3;

#[derive(Default)]
struct Activity {
    active: bool,
    recent: VecDeque<Sound>,
}

impl Activity {
    fn update(&mut self, sound: Sound) -> Option<bool> {
        self.recent.push_front(sound);
        self.recent.truncate(OTHER_SAMPLES);
        let last = |n: usize| self.recent.iter().take(n);
        let loud = |n: usize| last(n).filter(|s| **s != Sound::Quiet).count();
        let media = |n: usize| last(n).filter(|s| **s == Sound::Media).count();
        let changed = if self.active {
            self.recent.len() >= QUIET_SAMPLES && media(QUIET_SAMPLES) == 0 && loud(QUIET_SAMPLES) <= QUIET_LOUD
        } else {
            media(MEDIA_SAMPLES) == MEDIA_SAMPLES || loud(OTHER_SAMPLES) >= OTHER_LOUD
        };
        if !changed {
            return None;
        }
        self.active = !self.active;
        self.recent.clear();
        Some(self.active)
    }
}

pub fn start(engine: &Arc<Engine>, enabled: bool) {
    engine.auto_pause.store(enabled, Ordering::Relaxed);
    let weak = Arc::downgrade(engine);
    std::thread::spawn(move || {
        if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
            return;
        }
        let mut activity = Activity::default();
        let mut managers = Vec::new();
        let sessions = MediaSessions::RequestAsync().and_then(|op| op.join());
        if let Err(e) = &sessions {
            log::warn!("media sessions unavailable, pausing only for long sounds: {e}");
        }
        let mut refresh = Instant::now();
        while let Some(engine) = weak.upgrade() {
            if engine.auto_pause.load(Ordering::Relaxed) && (activity.active || engine.is_playing()) {
                if Instant::now() >= refresh {
                    managers = outputs().unwrap_or_default();
                    refresh = Instant::now() + Duration::from_secs(3);
                }
                let loud = managers.iter().any(|m| playing(m).unwrap_or(false));
                let sound = match &sessions {
                    _ if !loud => Sound::Quiet,
                    Ok(s) if media_playing(s).unwrap_or(false) => Sound::Media,
                    _ => Sound::Other,
                };
                if let Some(active) = activity.update(sound) {
                    engine.send(Command::OtherAudio(active));
                }
            } else {
                if activity.active {
                    engine.send(Command::OtherAudio(false));
                }
                activity = Activity::default();
                managers.clear();
                refresh = Instant::now();
            }
            drop(engine);
            std::thread::sleep(Duration::from_millis(200));
        }
        drop(managers);
        drop(sessions);
        unsafe { CoUninitialize() };
    });
}

#[cfg(test)]
fn feed(activity: &mut Activity, sound: Sound, samples: usize) -> Vec<bool> {
    (0..samples).filter_map(|_| activity.update(sound)).collect()
}

#[test]
fn media_pauses_after_a_second_and_resumes_after_two_quiet_ones() {
    let mut activity = Activity::default();
    assert!(feed(&mut activity, Sound::Media, 4).is_empty());
    assert_eq!(activity.update(Sound::Media), Some(true));
    // A breath in a video doesn't resume the music.
    assert!(feed(&mut activity, Sound::Quiet, 9).is_empty());
    assert!(feed(&mut activity, Sound::Media, 1).is_empty());
    assert!(feed(&mut activity, Sound::Quiet, 9).is_empty());
    assert_eq!(activity.update(Sound::Quiet), Some(false));
}

#[test]
fn short_sounds_never_pause() {
    // A two-second alert, then silence.
    let mut activity = Activity::default();
    assert!(feed(&mut activity, Sound::Other, 10).is_empty());
    assert!(feed(&mut activity, Sound::Quiet, 20).is_empty());
    // Fast chess: a 400 ms move sound every second for a minute.
    for _ in 0..60 {
        assert!(feed(&mut activity, Sound::Other, 2).is_empty());
        assert!(feed(&mut activity, Sound::Quiet, 3).is_empty());
    }
}

#[test]
fn long_sound_from_an_app_without_a_media_session_pauses() {
    let mut activity = Activity::default();
    assert!(feed(&mut activity, Sound::Other, 15).is_empty());
    assert_eq!(activity.update(Sound::Other), Some(true));
}

#[test]
fn stray_sounds_after_a_video_do_not_hold_the_pause() {
    let mut activity = Activity::default();
    assert_eq!(feed(&mut activity, Sound::Media, 5), [true]);
    let mut changes = feed(&mut activity, Sound::Quiet, 4);
    changes.extend(feed(&mut activity, Sound::Other, 2));
    changes.extend(feed(&mut activity, Sound::Quiet, 4));
    assert_eq!(changes, [false]);
}

#[test]
fn knows_its_own_media_session() {
    assert!(is_own("app.resonance.player"));
    assert!(is_own("Undertone.exe"));
    assert!(!is_own("Chrome"));
    assert!(!is_own("MSEdge"));
}

#[test]
#[ignore = "requires a Windows playback device"]
fn can_read_windows_sessions() {
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap() };
    let managers = outputs().unwrap();
    assert!(!managers.is_empty());
    let mut count = 0;
    for manager in &managers {
        let sessions = unsafe { manager.GetSessionEnumerator().unwrap() };
        for i in 0..unsafe { sessions.GetCount().unwrap() } {
            let session = unsafe { sessions.GetSession(i).unwrap() };
            audible(session).unwrap();
            count += 1;
        }
    }
    println!("Checked {count} sessions across {} outputs", managers.len());
    drop(managers);
    unsafe { CoUninitialize() };
}
