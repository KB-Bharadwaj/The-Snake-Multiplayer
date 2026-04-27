# Two Player Snake

A local two-player Snake game built with React and Vite. Both players share one keyboard and compete on the same screen.

## Controls

| Player | Move | Boost |
| --- | --- | --- |
| Player 1 | `W` `A` `S` `D` | `Space` |
| Player 2 | Arrow keys | `Enter` |

Press `Esc` to pause and show Resume/Quit options.

## Gameplay

- Each snake starts with 5 length points.
- Food appears every 5 seconds.
- Eating food adds 1 point and 1 unit of length.
- Boosting moves at 2x speed and drains 0.2 length points per second.
- Boosting is disabled at the minimum length of 3.
- Hitting the screen boundary causes that player to lose.
- Hitting the other player's body causes that player to lose.
- Head-on and self-collisions are also handled.

## Run Locally

```bash
npm install
npm run dev
```

Build a production version:

```bash
npm run build
```
