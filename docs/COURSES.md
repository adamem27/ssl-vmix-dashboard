# Race courses

A course is an ordered list of points. Boats must pass them in order; the engine detects each passing from the position data.

## Point types
| Type | Elements | How it counts |
|---|---|---|
| Start line | 2 (pin + committee boat) | crossing from the pre-start side to the course side after the gun; on the course side at the gun = OCS |
| Mark | 1 buoy | the boat enters the mark circle (default from the race, per-point override). With **Rounding** port/starboard the boat has to go round it on that side: it counts at the moment the boat passes the far side of the buoy (upwind of a windward mark); crossing in front of the buoy does not count |
| Gate | 2 buoys | crossing the line between them from the side of the previous point (either buoy may be rounded). **Crossing direction = any** accepts both ways |
| Finish line | 2 | crossing from the side of the previous point; can be the start line |
| Extra mark | 1-2 | shown on the map only (e.g. wing marks, spreader, safety boat), not part of the race |

Per point: short name, rounding, crossing direction, mark circle (m), show laylines, show split times, hide on timeline.

## Element kinds
Buoy, committee boat, pin, gate left / right, finish boat, finish pin, mark boat, chase boat, other. An element has either a fixed position or a tracker.

## Templates (course editor: Generate from template)
- **Windward-leeward with gate**: Start, M1, Gate, M1 (2), ... Finish. Laps = number of windward legs; optional gate before the finish.
- **Windward-leeward with one leeward mark**: same with a single leeward mark.
- **Olympic trapezoid**: Start, M1, M2, M3, Gate, then windward-leeward laps, Finish.
- **Triangle**: Start, M1, M2, M3 per lap, Finish.
- Anything else (coastal, distance, slalom): add points by hand, then use **Repeat part** for laps and the arrows to reorder.

The preview colours each leg by the wind (upwind, downwind, reach). The race ranking uses the same classification: along-the-wind distance on up/downwind legs, straight line on reaches.
