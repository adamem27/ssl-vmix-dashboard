# Live feed for 3D (Unreal Engine, Unity, three.js)


Part of the SSL dashboard (Tracking section). Boat ids are `b` + the team code (`bCAN`), so they stay the same in every race; course elements are `e` + the buoy id.

Schema `ssl-tracking-feed/1`. One JSON message per WebSocket text frame. The server does the work a renderer should not have to do: smoothing GPS, interpolating boats and buoys to the render rate, computing wind angles, ranks and events. A renderer only places actors and plays events.

## Connect

```
ws://<host>/feed/v1?race=<id>&hz=10                     live, 10 frames/s, 2 s behind real time
ws://<host>/feed/v1?race=<id>&mode=replay&speed=4       replay from 2 min before the gun at 4x
ws://<host>/feed/v1?race=<id>&mode=replay&from=<ms|ISO> replay from a given time
```

| Parameter | Default | Meaning |
|---|---|---|
| `race` | (required) | Race id (Tracking → race page, or `GET /api/racing/races`) |
| `hz` | 10 | Frames per second, 1 to 30 |
| `mode` | `live` | `replay` plays stored data; a race past its end time is always a replay |
| `speed` | 1 | Replay speed, 0.1 to 64 |
| `from` | gun − 2 min | Replay start: milliseconds since epoch or an ISO date |
| `delay` | `auto` | Live only: seconds behind real time, so there is always a next fix to interpolate to. `auto` follows how often the trackers send (every 5 s: about 6 s behind) and changes gently; give a number only when a fixed delay matters more than smooth boats |

Without a socket (offline renders, tests):

```
GET /api/racing/races/<id>/feed/scene
GET /api/racing/races/<id>/feed/frames?from=<ms|ISO>&to=<ms|ISO>&hz=5     at most one hour per request
```

## Which races there are

```
GET /api/racing/events                  every event: id, name, timezone, startsOn, days, from, to, number of races, how many are live
GET /api/racing/schedule?event=<id>     its races in order of start (the active event without `event`)
```

A race has `state` (`upcoming`, `live`, `replay`, `cancelled`, the same as on the Races page), `startAt` (ms), `boats`, `online` (boats heard in the last minute) and `hasData` (positions of its boats are stored). Play a race when it is `live` or `replay` and has either.

## Coordinates and units

- `origin` (in the scene) is the centre of the course area. `x` is metres east and `y` metres north of it (local tangent plane, accurate to centimetres within a few kilometres). In Unreal, use `X = y * 100`, `Y = x * 100` (cm, X forward = north) or your own convention; `z` is 0 for now.
- Headings (`cog`, `hdg`, `twd`) are degrees true, clockwise from north. `twd` is where the wind comes **from**.
- Speeds: `sog` in m/s and `sogKn` in knots. Times: ms since epoch, UTC.

## Messages from the server

### `scene` (first message, again by itself when the start time, boats, marks or course change, and on request)

```json
{"type":"scene","schema":"ssl-tracking-feed/1","mode":"replay","hz":10,
 "race":{"id":62,"name":"Final day · Grand Final","event":"SSL Gold Cup Rio 2026","timezone":"America/Sao_Paulo","startAt":"2026-12-13T16:50:00.000Z","upwindAngle":42,"downwindAngle":144,
         "boatClass":{"id":"ssl47","name":"SSL47","sport":"sailing","lengthM":13.35}},
 "area":{"w":-43.17,"s":-22.93,"e":-43.13,"n":-22.89},
 "origin":{"lat":-22.910142,"lon":-43.15224},
 "boats":[{"id":"bCAN","name":"Canada","sail":"CAN","flag":"CAN","color":"#fabed4","trackers":1}],
 "elements":[{"id":"e11","name":"Start Pin","tracked":true}],
 "course":[{"index":0,"kind":"start_line","label":"Start","elements":["e11","e7"],"rounding":null},{"index":1,"kind":"mark","label":"M1","elements":["e1"],"rounding":"port"}],
 "span":{"from":1797180300000,"to":1797183900000}}
```

`boatClass` is the event's choice in Event setup: `id` is `ssl47`, `tp52`, `j70`, `optimist`, `ilca6`, `ilca7`, `470`, `49er`, `49erfx`, `nacra17`, `sailboat`, `motorboat` or `other`; `sport` is `sailing`, `motorboat` or `other`; `lengthM` is the hull length in metres. `flag` is the country whose flag a boat carries (its code when no country is set).

`area` is the race area marked on the map in Event setup (degrees: west, south, east, north), or `null` when it is not marked. A renderer can make its shore, hills and buildings from it. It is in `GET /api/racing/events` as well, so the scenery can be made before race day. `race.test` is true for a test race or a rehearsal: nobody is on the water.

Spawn one actor per boat and per element. `course` lists the order of marks, lines and gates by element id.

### `frame` (every 1/hz s)

```json
{"type":"frame","seq":412,"t":1797181000000,
 "wind":{"twd":172.9,"tws":null,"source":"estimated"},
 "boats":[{"id":"bCAN","visible":true,"lat":-22.9214011,"lon":-43.1576908,"x":-558.29,"y":-1251.96,"z":0,
           "sog":3.87,"sogKn":7.53,"cog":208,"hdg":208,"rot":-1.1,"heel":null,"pitch":null,
           "twa":35,"tack":"port","vmgKn":6.16,"rank":3,"dtg":7900,"dbl":23,"leg":1,"done":false,"stale":false}],
 "elements":[{"id":"e11","visible":true,"lat":-22.91014,"lon":-43.152201,"x":3.99,"y":0.22}]}
```

| Boat field | Meaning |
|---|---|
| `hdg` | Heading for the hull. Today equal to `cog`; with a compass/IMU tracker it becomes the real heading |
| `rot` | Rate of turn, deg/s (> 0 turning right): use it to lean the boat or drive animation |
| `heel`, `pitch` | `null` until IMU trackers are fitted |
| `twa`, `tack` | True wind angle 0 to 180 and the tack (`port`/`starboard`) |
| `vmgKn` | Velocity made good towards the next mark along the wind |
| `rank`, `dtg`, `dbl` | Position, distance to go (m) and distance behind the leader (m) |
| `leg` | Leg number, 1 = first leg after the start |
| `stale` | No position for over 10 s: the boat stands at its last place. After 15 s it comes with `visible: false` |
| `done` | The boat has finished or is out of the race (DNF, OCS…): its tracker may go silent without a warning |

Live frames also carry `late` (ms the feed is behind real time) and `onAir` (ms, the delay of the graphics on air, TRACKING GFX → Delay and 3D; 0 = none). To show the same moment as the graphics, play `onAir - late` ms behind the newest frame; that needs to be at least about a second.

Buoys are on RIBs and move (laid, shifted for a course change, towed home): always use the element positions from each frame.

### `event`

```json
{"type":"event","t":1797180398000,"kind":"tack","boat":"bESP","data":{"lossM":18,"durationS":10,"headingIn":123,"headingOut":239,"minSpeedKn":0.4}}
```

Kinds: `start`, `rounding` (data: index, label), `finish`, `tack`, `gybe`, `penalty`, `lead_change` (data: from, to). Use them for camera cuts, captions and sound.

## Messages from the renderer

```json
{"type":"seek","t":1797181000000}
{"type":"speed","value":8}
{"type":"pause"}
{"type":"play"}
{"type":"scene"}
{"type":"shown","t":1797181000000,"replay":false}
```

`shown`, once a second in a live race: the moment on the renderer's screen (`replay`: an earlier one on purpose). TRACKING GFX shows in its section Delay and 3D whether the picture and the graphics are at the same moment.

## Unreal Engine sketch

1. Use the WebSockets module (`FWebSocketsModule::Get().CreateWebSocket(url)`), parse with `FJsonSerializer`.
2. On `scene`: spawn a Blueprint per boat (`id` → actor map) and per element.
3. On `frame`: for each boat `SetActorLocationAndRotation(FVector(y*100, x*100, 0), FRotator(pitch, hdg, heel))`. Frames come at the render rate already interpolated; for 60 fps, lerp between the last two frames.
4. On `event`: trigger sequences (tack spray, rounding camera, lead change overlay).
