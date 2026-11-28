# Capacitor Android plugin

`HandySensorPlugin.java` is a Capacitor plugin backed by Android's USB host APIs.
It requests permission before opening the device, claims interface `0`, uses
vendor control transfers (`0x40` OUT, `0xc0` IN), and loops on bulk IN endpoint
`0x82` until the requested byte count is read. Progress events are emitted to
JavaScript; `cancel` stops an in-flight bulk read.

`AndroidManifest.xml` declares USB host support and `ACTION_USB_DEVICE_ATTACHED`.
`device_filter.xml` restricts attached-device handling to VID `0x04b4` (1204) and
PID `0x0042` (66). The plugin needs no root access and does not use any desktop
driver.

The native module is source-only here. Android SDK/Gradle and an OTG-capable
device are required to build it and to validate a real `3,884,888`-byte capture;
neither is available in this workspace. The TypeScript bridge is verified with
mocked plugin calls in `test/capacitor-android.test.ts`.
