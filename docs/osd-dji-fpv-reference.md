# DJI FPV goggle OSD reference

This note records what a DJI FPV pilot sees in DJI FPV Goggles V2 and DJI Goggles 2, then the layout Aether FPV implements. DJI manual pages, DVR frames, and screenshots are described and linked here. They are not committed.

Positions are percentages of the 16:9 goggle frame (origin top-left). Font size is a percentage of frame height. Each value is marked **measured** (read from a linked figure or a public telemetry field) or **estimated** (inferred when the figure is small, firmware differs, or sources disagree).

## Sources

| ID | Source | What it shows |
| --- | --- | --- |
| S1 | [DJI FPV User Manual EN, 2022-01-12](https://dl.djicdn.com/downloads/DJI_FPV/20220112/DJI_FPV_User_Manual_EN.pdf) pages 32–33, Home Screen | Annotated V2 home screen and the numbered item list |
| S2 | [DJI FPV User Manual v1.2 EN](https://dl.djicdn.com/downloads/DJI_FPV/20210615UM/DJI_FPV_User_Manual_v1.2_EN.pdf) | Same Home Screen section; flight modes N/S/M; units |
| S3 | [DJI FPV Goggles V2 User Guide v1.2](https://dl.djicdn.com/downloads/DJI_FPV/DJI_FPV_Goggles_V2_User_Guide.pdf) | 1440×810 single-screen resolution; 810p live view |
| S4 | [DJI Goggles 2 User Manual v1.0](https://dl.djicdn.com/downloads/DJI_Goggles_2/User_Manual/20230428/DJI_Goggles_2_User_Manual_v1.0_en.pdf) pages 27–28 | Home screen with H/D, speeds, battery, flight time, bitrate, home point |
| S5 | [DJI FPV downloads](https://www.dji.com/downloads/products/fpv) | Manual index |
| S6 | [DJI FPV menu transcription](https://gernot-walzl.at/Drones/dji_fpv_menu.html) | Units: Metric (m), Metric (km), Imperial; Home Point on/off |
| S7 | Public Goggles V2 `.srt` fields, described by [IntoFPV](https://intofpv.com/t-dji-channel-video-signal-strength-in-osd) and [DJI goggle SRT notes](https://dronelogapi.com/fpv-goggles-srt-parser) | `flightTime`, `uavBat` voltage, `delay` ms, `bitrate` Mbps, `signal` bars |
| S8 | [DJI FPV specs in S1](https://dl.djicdn.com/downloads/DJI_FPV/20220112/DJI_FPV_User_Manual_EN.pdf) | Up to 50 Mbps; minimum latency 28 ms in low-latency 810p/120 |
| S9 | YouTube: [Switching working modes on DJI FPV Goggles V2](https://www.youtube.com/watch?v=1QhUOmRLNAA) | V2 has a DJI FPV drone UI distinct from the Air Unit / Vista UI |
| S10 | YouTube search: [DJI FPV goggles DVR](https://www.youtube.com/results?search_query=DJI+FPV+goggles+V2+DVR+manual+mode) | Public DVR clips. V2 drone-mode DVR often stores a clean feed plus `.srt`; Goggles 2 can burn the camera-view OSD into the recording |
| S11 | [r/Djifpv: no attitude display in Manual](https://www.reddit.com/r/Djifpv/comments/mg03ku/why_is_there_no_attitudegyroscope_display_in/) | Pilots report no attitude ball in Manual |
| S12 | [DJI forum: RC signal lost / motor start](https://forum.dji.com/forum.php?mod=viewthread&tid=242344) | “RC signal lost”; motors start with a stick command or double-press of the lock button |

## Where sources disagree

1. **Callout numbers on the S1 figure do not match the S1 item list.** The figure labels a compass “N”, a “2D” badge, Wi-Fi, and channel 15. The item list on the next page describes GPS status, aircraft battery, remaining flight time, flight mode, and home point. Goggles 2 (S4) uses the same mountain-lake figure with N, H, D, and speeds. Treat the **item list plus the Goggles 2 figure** as the DJI FPV drone UI, and treat the mismatched callout OCR as a manual inconsistency.
2. **Flight time.** S1 item 9 is *remaining* flight time, drawn `17'02"`, and the item list says it is the remaining flight time after the motors start. S7 `.srt` records *elapsed* `flightTime`. Aether defaults to remaining flight time in the DJI `MM'SS"` pattern, matching S1 item 9 (`17'02"`). Settings can switch the same clock to elapsed armed time. A saved profile keeps its stored choice. A profile with no saved flight-time value gets remaining.
3. **Speed units.** S1 telemetry is `m/s`. S6 lists Metric (m), Metric (km), and Imperial. Aether defaults to km/h because this slice asked for km/h, with an m/s setting.
4. **Voltage, bitrate, latency, satellite count.** S1 lists GPS *status* and signal bars. S4 lists video bitrate. S7 `.srt` records pack voltage, delay, and bitrate. Satellite count is standard on later DJI Fly goggle views and is requested for this HUD; V2 drone-mode figures more often show a GPS icon than a number. Aether shows the count and marks the model simulated.
5. **Attitude.** S1/S4 show a pitch readout and vertical scale (gimbal/camera pitch), not a full artificial horizon. S11 says Manual has no attitude ball. Aether draws a horizon and center mark in N and S, and only a minimal center mark in M.
6. **Top row vs bottom corners.** The slice request grouped mode, battery, time, GPS, signal, bitrate, and latency as a top row. S1 and S4 place mode, H, D, and speeds on the **bottom left**, and battery, time, GPS, and signal on the **bottom right**. Aether follows the goggle corners so a DJI FPV pilot sees the same regions, and records the request’s top-row grouping here.

## Official DJI FPV drone-mode layout

Measured from the S1 page 32 figure (home-screen crop) and checked against the S4 figure. The printed figure is small, so positions are ±2% and marked measured at that tolerance. Font sizes are estimated from glyph height versus frame height.

```
 0%        25%        50%        75%       100%
  +----------+----------+----------+----------+  0%
  |          [==== obstacle bar ====]         |
  |                                    15min  | 28%
  |                                    10min  |
  |                              scale -10°   | 42%
  | <H                                        | 58%
  |                     [ RTH prompt      ]   | 68%
  | N  6m/s   9m/s              17'02"  bars  | 90%
  |    H 100m D 1000m  25m              75%   | 94%
  +----------+----------+----------+----------+ 100%
```

| Element | DJI placement | x% | y% | Font / frame height | Colour | Units / format | Source | Mark |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Obstacle bar | Top center | 50 | 3 | bar, not text | red / orange / gray | relative range | S1 item 1 | measured |
| RTH timers | Upper right | 93 | 28 / 35 | ~2.4% | white | `15min`, `10min` | S1 figure callout 2 | measured |
| Pitch scale | Right | 90 | 42 | ~2.6% | white | `-10°` | S1 figure; S4 `10°` | measured |
| Home point | Floats with bearing | 4 | 58 in the figure | ~2.8% | white | arrow + `H` | S1 item 14 | measured |
| Prompts | Right, above telemetry | 82 | 68 | ~2.2% | white on dark prompt | `Low battery RTH` | S1 item 4 | measured |
| Flight mode | Bottom left | 6.5 | 93.5 | ~3.4% | white badge | `N` `S` `M` | S1 item 13; S4 shows `N` | measured |
| Vertical speed | Above H | 13 | 89 | ~2.2% | white | `6m/s` | S1 item 12 | measured |
| Height H | Bottom left | 13 | 94 | ~2.6% | white | `H 100m` from home | S1 item 12 | measured |
| Horizontal speed | Above D | 24 | 89 | ~2.2% | white | `9m/s` | S1 item 12 | measured |
| Distance D | Bottom left | 24 | 94 | ~2.6% | white | `D 1000m` | S1 item 12 | measured |
| Ground distance | Beside D, only &lt; 10 m | 33 | 94 | ~2.4% | red in the figure | `25m` | S1 item 11 | measured |
| Remaining time | Bottom right | 74 | 94 | ~2.6% | white | `17'02"` | S1 item 9 | measured |
| GPS | Bottom right | 81 | 94 | icon | white; weak = warm | status / count | S1 item 6; S4 item 6 | estimated |
| Signal bars | Bottom right | 86 | 94 | icon | white | RC + video bars | S1 item 7 | measured |
| Aircraft battery | Far bottom right | 95 | 94 | ~2.6% | white | `75%` | S1 item 10 | measured |
| Goggles battery | Bottom right | 68 | 94 | ~2.4% | white | `75%` | S1 item 5 | measured |
| Video bitrate | Near signal cluster | 78 | 89 | ~2.2% | white | Mbps | S4 item 7; S7 | estimated on V2 figure |
| Latency | With bitrate in `.srt` | — | — | — | — | `28ms` class | S7, S8 | measured in SRT, not on S1 figure |
| Pack voltage | `.srt` `uavBat` | — | — | — | — | `22.8V` | S7 | measured in SRT |
| REC | microSD / record | top or right | — | icon | red when recording | flashing record | S1 item 2 | estimated |

Typography on the figures is a clean white sans with a dark edge or shadow, no filled panels. Exact DJI font files are proprietary and are not used.

## Aether FPV layout (implemented)

The sim keeps DJI corners, white type, and DJI units, and adds the requested voltage, satellite count, bitrate, and latency. Training overlays stay outside this HUD.

Frame: 16:9, letterboxed and centered. Pixel scale targets 1920×1080 and 1440×810.

```
 0%                         50%                        100%
  +------------------------------------------------------+ 0%
  | REC                                           prompts |
  |                                                       |
  |                    horizon + center mark              | 50%
  |                    (N/S only; M = center mark)        |
  | <H                                                    |
  | N   12.4 km/h          20 sats  ||||  49.6Mbps 28ms   |
  |     H 2.4m   D 0m      00'00"   100%  25.2V           | 94%
  +------------------------------------------------------+
```

| Element ID | x% | y% | Anchor | Font / height | Colour | Format | Mark |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `osd-rec` | 4.5 | 12.5 | left | 2.2% | `#ff3b30` | `REC` while armed | estimated |
| `osd-prompt` | 50 | 68 | center | 2.2% | white; warn `#ffb020`; critical `#ff3b30` on a dark panel | DJI-style sentence, fixed under the centre mark | estimated |
| `osd-mode` | 5.2 | 93.2 | center | 3.4% | white | `N` `S` `M` | measured from S1/S4 |
| `osd-speed` | 13.5 | 88.6 | left | 2.2% | white | `12.4 km/h` or `3.4 m/s` | format measured; km/h default is a slice choice |
| `osd-alt` | 13.5 | 93.8 | left | 2.6% | white | `H 2.4m` | measured labels |
| `osd-home-dist` | 24.5 | 93.8 | left | 2.6% | white | `D 120m` | measured labels |
| `osd-home-arrow` | 6.0 | 58.0 | center | 2.8% | white | rotating arrow + `H` | measured park position; bearing is live |
| `osd-gps` | 63.8 | 93.6 | left | 2.4% | white | `20` | estimated |
| `osd-signal` | 68.4 | 93.6 | left | 2.4% | white | 0–4 bars | measured icon; bar count estimated |
| `osd-bitrate` | 81.5 | 88.6 | left | 2.1% | white | `49.6Mbps` | S4/S7 |
| `osd-latency` | 90.4 | 88.6 | left | 2.1% | white | `28ms` | S7/S8 |
| `osd-timer` | 76.0 | 93.8 | left | 2.5% | white | `17'02"` remaining by default; elapsed is a setting | pattern measured; S1 item 9 is remaining time |
| `osd-battery` | 85.8 | 93.8 | left | 2.6% | white / warn / critical | `100%` | measured |
| `osd-voltage` | 92.2 | 93.8 | left | 2.3% | white | `25.2V` | S7 |
| `osd-attitude` | 50 | 50 | center | horizon | white | N/S full; M center mark only | estimated vs S11 |
| `osd-armed` | 50 | 78 | center | 2.2% | white | `Motors locked` while disarmed | estimated; the manual describes motor start and does not print this prompt |
| crash / tip-over | prompt panel | — | — | 2.2% | red on a dark rounded panel | `Aircraft crashed` / `Aircraft tipped over` | estimated; the UM documents other `Warning:` lines and does not print these two |
| connect prompt | 50 | 84 | center | 2.2% | white, no panel | `Connect controller` until a pad or keyboard is active | estimated |

Low battery: warn at or below 30% SoC, critical at or below 15%. Those thresholds are **estimated**; DJI low-battery RTH is computed from distance home, not a single published percent.

Home is recorded when the motors arm and refreshed when the craft leaves the ground, matching the manual note that the Home Point is recorded upon takeoff. On the pad before takeoff the HUD shows `H 0.0m` and `D 0.0m`. Horizontal speed is zero while disarmed or landed, and below 0.3 m/s.

In FPV view the game toolbar hides after arming once the pointer has been idle for 2 s. Esc, the controller Options/Share button, or a pointer in the top 40 px shows it again. Chase cam keeps the toolbar.

Remaining time uses usable capacity left divided by hover current. Hover current comes from the catalog hover electrical power and nominal pack voltage. A full DJI FPV pack reads about 16 minutes, matching the catalog hover model. In flight the current is an 8 s average, floored at hover current. Disarmed, crashed, or idle samples use hover current instead of the near-zero pack current. This is an estimate from the battery model, not a DJI prediction.

## Simulated link model

GPS count, signal bars, bitrate, and latency are deterministic functions of sim time and distance from home. They are not a radio model. Code comments mark them simulated.

- GPS: 18–22 satellites, slow deterministic drift.
- Signal: 4 bars near home, falling with distance.
- Bitrate: about 50 Mbps in a clean link (S8), lower when signal falls.
- Latency: about 28 ms in a clean link (S8), rising as signal falls.

## Analog look

Optional Betaflight-style character canvas: white glyphs, black outline, PAL 30×16 on small frames and HD 50×18 when the goggle frame is at least 1100 px wide. Fields sit in fixed column slots with a blank column between neighbours. Bitrate and latency drop on the 30-column canvas. The alignment grid is drawn only with `?dev=1` or the test flag. Voltage sits on the bottom safe row. The charset is generated in-repo and lazy-loaded. It is not a DJI or Betaflight font file.

## Font

Digital look uses **Barlow Medium / SemiBold**, SIL Open Font License 1.1, bundled under `public/fonts/`. Barlow is a low-contrast grotesk with open apertures, close to the plain goggle sans. DJI’s own face is not licensed for redistribution.
