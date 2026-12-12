use crate::audio::engine::{Command, Engine};
use std::sync::{atomic::Ordering, Arc};
use std::time::{Duration, Instant};
use windows::core::{Interface, Result};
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

#[derive(Default)]
struct Activity {
    active: bool,
    consecutive: u8,
}

impl Activity {
    // Two loud samples to pause, two seconds of quiet to resume between sentences.
    fn update(&mut self, loud: bool) -> Option<bool> {
        if loud == self.active {
            self.consecutive = 0;
            return None;
        }
        self.consecutive += 1;
        if self.consecutive < if loud { 2 } else { 10 } {
            return None;
        }
        self.consecutive = 0;
        self.active = loud;
        Some(loud)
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
        let mut refresh = Instant::now();
        while let Some(engine) = weak.upgrade() {
            if engine.auto_pause.load(Ordering::Relaxed) && (activity.active || engine.is_playing()) {
                if Instant::now() >= refresh {
                    managers = outputs().unwrap_or_default();
                    refresh = Instant::now() + Duration::from_secs(3);
                }
                let loud = managers.iter().any(|m| playing(m).unwrap_or(false));
                if let Some(active) = activity.update(loud) {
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
        unsafe { CoUninitialize() };
    });
}

#[test]
fn ignores_blips_and_brief_silence() {
    let mut activity = Activity::default();
    for loud in [true, false, true] {
        assert_eq!(activity.update(loud), None);
    }
    assert_eq!(activity.update(true), Some(true));
    for _ in 0..9 {
        assert_eq!(activity.update(false), None);
    }
    assert_eq!(activity.update(true), None);
    for _ in 0..9 {
        assert_eq!(activity.update(false), None);
    }
    assert_eq!(activity.update(false), Some(false));
    assert_eq!(activity.update(false), None);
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
