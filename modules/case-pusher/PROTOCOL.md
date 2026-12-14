# GCB200 / case display — what we reverse-engineered

## What PID 8336 / GCB200.exe actually is

- Path: `C:\Program Files (x86)\GCB200\...\GCB200.exe`
- Internal name: `usb_hid.exe` (UsbHidLcd / TURZX family, v2.2.1)
- Obfuscated .NET that **renders theme bitmaps** (`NZXT_BLUR.data`) and pushes them to a panel
- Config fields include `deviceIndex`, sensor names, bars, fonts, OSD — not a single fixed “temp struct” only

## Your live hardware path

On this PC the panel enumerates as:

| Field | Value |
|---|---|
| Port | `COM3` |
| USB | `VID_1A86` / `PID_5722` |
| Serial | `USB35INCHIPSV2` |

That chip family is used by Turing UsbMonitor / Gamepower HeatSync / similar GPU-bracket LCDs.

**GCB200 must be stopped** before another app can open `COM3` (exclusive serial).

## Wire protocol we use (`gcb200_serial_a9`)

Observed on the same `USB35INCHIPSV2` hardware (Gamepower HeatSync RE; compatible command framing as Turing Rev A 6-byte headers):

- Baud: **115200**, 8N1, DTR/RTS on, no XON/XOFF
- Packet: **20 bytes**
- Command: **`0xA9`** (stats / live temps)

```
bytes 0..5  = packed 10-bit header (x1,y1,x2,y2) + command 0xA9
bytes 6..7  = CPU temp digits (tens, ones)
bytes 8..9  = GPU temp digits (tens, ones)
bytes 10..11= load bars 0..7 (CPU, GPU)
bytes 12..19= padding / reserved
```

Header packing matches Turing Rev A `SendCommand` geometry packing.

## Other profiles in this module

| Protocol id | Transport | Notes |
|---|---|---|
| `gcb200_serial_a9` | Serial COM | Primary for your bracket |
| `jonsbo_hid_64` | HID output report | 64-byte numeric frame (VID 5131 / PID 2007 family) |
| `custom_serial` | Serial | You set byte offsets for cpu/gpu numbers |
| `custom_hid` | HID | You set report id + offsets |

## Multi-device

Saved config is a list of device bindings:

```json
{
  "devices": [
    {
      "id": "bracket-1",
      "enabled": true,
      "transport": "serial",
      "path": "COM3",
      "protocol": "gcb200_serial_a9",
      "map": { "cpuTemp": "cpu.temp", "gpuTemp": "gpu.temp", "cpuLoad": "cpu.percent", "gpuLoad": "gpu.util" }
    }
  ],
  "intervalMs": 1000
}
```

## Honest limits

- Full UsbHidLcd **theme/JPEG framebuffer** path inside GCB200 is larger (bitmap push). This module implements the **live stats packet** that drives temps/bars on USB35INCH holders.
- If your firmware only accepts theme frames, use USBPcap while GCB200 runs and compare; we can add a bitmap protocol next.
