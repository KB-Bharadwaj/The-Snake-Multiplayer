import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CirclePause, Gauge, Play, RotateCcw, Trophy, X } from "lucide-react";
import "./styles.css";

const CELL_SIZE = 36;
const BASE_STEP_MS = 120;
const FOOD_INTERVAL_MS = 5000;
const START_LENGTH = 5;
const MIN_LENGTH = 3;
const BOOST_DRAIN_PER_SECOND = 0.2;
const MAX_FOODS = 8;
const MIN_BOARD_WIDTH = START_LENGTH * 2 + 4;
const MIN_BOARD_HEIGHT = 10;

const DIRECTIONS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const PLAYERS = {
  one: {
    id: "one",
    name: "Player 1",
    shortName: "P1",
    color: "#23c483",
    headColor: "#b8f7dc",
    startDirection: "right",
    keys: "W A S D",
    boostKey: "Space",
  },
  two: {
    id: "two",
    name: "Player 2",
    shortName: "P2",
    color: "#ff4d7d",
    headColor: "#ffd2df",
    startDirection: "left",
    keys: "Arrow keys",
    boostKey: "Enter",
  },
};

function getBoardSize() {
  const width = Math.max(MIN_BOARD_WIDTH, Math.floor(window.innerWidth / CELL_SIZE));
  const height = Math.max(MIN_BOARD_HEIGHT, Math.floor(window.innerHeight / CELL_SIZE));
  return { width, height };
}

function cellKey(cell) {
  return `${cell.x},${cell.y}`;
}

function isOpposite(next, current) {
  return DIRECTIONS[next].x + DIRECTIONS[current].x === 0 && DIRECTIONS[next].y + DIRECTIONS[current].y === 0;
}

function createSnake(id, board) {
  const config = PLAYERS[id];
  const y = id === "one" ? Math.floor(board.height * 0.33) : Math.floor(board.height * 0.66);
  const leftStart = Math.max(START_LENGTH, Math.floor(board.width * 0.22));
  const rightStart = Math.min(board.width - START_LENGTH - 1, Math.floor(board.width * 0.78));
  const startX = id === "one" ? leftStart : rightStart;
  const direction = DIRECTIONS[config.startDirection];
  const body = Array.from({ length: START_LENGTH }, (_, index) => ({
    x: startX - direction.x * index,
    y,
  }));

  return {
    ...config,
    body,
    direction: config.startDirection,
    pendingDirection: config.startDirection,
    length: START_LENGTH,
    eaten: 0,
    alive: true,
    boosting: false,
    accumulator: 0,
  };
}

function createAudioEngine() {
  let context = null;

  const getContext = () => {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return null;
    if (!context) context = new AudioContext();
    if (context.state === "suspended") context.resume();
    return context;
  };

  const tone = (frequency, duration, type = "square", volume = 0.05, delay = 0) => {
    const audio = getContext();
    if (!audio) return;

    const start = audio.currentTime + delay;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  };

  const sweep = (from, to, duration, volume = 0.04) => {
    const audio = getContext();
    if (!audio) return;

    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime;

    oscillator.type = "sawtooth";
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
  };

  return {
    play(sound) {
      if (sound === "start") {
        tone(196, 0.08, "square", 0.055);
        tone(294, 0.08, "square", 0.055, 0.08);
        tone(392, 0.12, "square", 0.06, 0.16);
      }
      if (sound === "eat") {
        tone(784, 0.07, "square", 0.055);
        tone(1175, 0.08, "square", 0.045, 0.06);
      }
      if (sound === "spawn") {
        tone(523, 0.07, "triangle", 0.025);
        tone(659, 0.07, "triangle", 0.025, 0.05);
      }
      if (sound === "boost") {
        tone(147, 0.05, "sawtooth", 0.025);
        tone(294, 0.05, "sawtooth", 0.022, 0.03);
      }
      if (sound === "pause") tone(220, 0.12, "triangle", 0.04);
      if (sound === "resume") tone(330, 0.08, "triangle", 0.04);
      if (sound === "gameOver") {
        sweep(180, 56, 0.36, 0.07);
        tone(70, 0.18, "square", 0.04, 0.16);
      }
    },
  };
}

function createGame() {
  const board = getBoardSize();
  return {
    board,
    players: {
      one: createSnake("one", board),
      two: createSnake("two", board),
    },
    foods: [],
    lastFoodSpawnAt: 0,
    winner: null,
    gameOverReason: "",
    startedAt: performance.now(),
  };
}

function randomFood(board, players, foods) {
  const occupied = new Set([
    ...players.one.body.map(cellKey),
    ...players.two.body.map(cellKey),
    ...foods.map(cellKey),
  ]);

  for (let attempt = 0; attempt < 500; attempt += 1) {
    const food = {
      x: Math.floor(Math.random() * board.width),
      y: Math.floor(Math.random() * board.height),
    };
    if (!occupied.has(cellKey(food))) return food;
  }

  return null;
}

function spawnFood(game, now, force = false) {
  const shouldSpawn = force || now - game.lastFoodSpawnAt >= FOOD_INTERVAL_MS;
  if (!shouldSpawn || game.foods.length >= MAX_FOODS) return game;

  const food = randomFood(game.board, game.players, game.foods);
  if (!food) return { ...game, lastFoodSpawnAt: now };

  return {
    ...game,
    foods: [...game.foods, food],
    lastFoodSpawnAt: now,
  };
}

function updatePlayerBoost(player, keys, deltaSeconds) {
  const wantsBoost = player.id === "one" ? keys.has("Space") : keys.has("Enter");
  const canBoost = player.length > MIN_LENGTH;
  const boosting = wantsBoost && canBoost;
  const drainedLength = boosting ? Math.max(MIN_LENGTH, player.length - BOOST_DRAIN_PER_SECOND * deltaSeconds) : player.length;

  return {
    ...player,
    boosting,
    length: drainedLength,
  };
}

function movePlayer(player, game) {
  const directionName = isOpposite(player.pendingDirection, player.direction) ? player.direction : player.pendingDirection;
  const direction = DIRECTIONS[directionName];
  const head = player.body[0];
  const nextHead = { x: head.x + direction.x, y: head.y + direction.y };

  let foods = game.foods;
  let length = player.length;
  let eaten = player.eaten;
  const foodIndex = foods.findIndex((food) => food.x === nextHead.x && food.y === nextHead.y);

  if (foodIndex >= 0) {
    foods = foods.filter((_, index) => index !== foodIndex);
    length += 1;
    eaten += 1;
  }

  const body = [nextHead, ...player.body];
  while (body.length > Math.ceil(length)) body.pop();

  return {
    player: {
      ...player,
      body,
      direction: directionName,
      pendingDirection: directionName,
      length,
      eaten,
    },
    foods,
  };
}

function bodyWithoutTail(player) {
  return player.body.slice(0, Math.ceil(player.length));
}

function collisionReport(players, board) {
  const reports = [];
  const oneHead = players.one.body[0];
  const twoHead = players.two.body[0];
  const oneBody = bodyWithoutTail(players.one).slice(1);
  const twoBody = bodyWithoutTail(players.two).slice(1);

  const outside = (head) => head.x < 0 || head.x >= board.width || head.y < 0 || head.y >= board.height;
  const touches = (head, body) => body.some((cell) => cell.x === head.x && cell.y === head.y);

  if (outside(oneHead)) reports.push({ loser: "one", reason: "Player 1 hit the boundary." });
  if (outside(twoHead)) reports.push({ loser: "two", reason: "Player 2 hit the boundary." });
  if (oneHead.x === twoHead.x && oneHead.y === twoHead.y) {
    reports.push({ loser: "one", reason: "Both snake heads collided." });
    reports.push({ loser: "two", reason: "Both snake heads collided." });
  }
  if (touches(oneHead, twoBody)) reports.push({ loser: "one", reason: "Player 1 hit Player 2's body." });
  if (touches(twoHead, oneBody)) reports.push({ loser: "two", reason: "Player 2 hit Player 1's body." });
  if (touches(oneHead, oneBody)) reports.push({ loser: "one", reason: "Player 1 ran into itself." });
  if (touches(twoHead, twoBody)) reports.push({ loser: "two", reason: "Player 2 ran into itself." });

  return reports;
}

function resolveWinner(game, reports) {
  if (!reports.length) return game;

  const losers = new Set(reports.map((report) => report.loser));
  const winner = losers.size === 2 ? "draw" : losers.has("one") ? "two" : "one";
  return {
    ...game,
    winner,
    gameOverReason: reports[0].reason,
    players: {
      one: { ...game.players.one, alive: !losers.has("one") },
      two: { ...game.players.two, alive: !losers.has("two") },
    },
  };
}

function tickGame(game, keys, deltaMs, now) {
  if (game.winner) return game;

  let next = spawnFood(game, now);
  const deltaSeconds = deltaMs / 1000;

  next = {
    ...next,
    players: {
      one: updatePlayerBoost(next.players.one, keys, deltaSeconds),
      two: updatePlayerBoost(next.players.two, keys, deltaSeconds),
    },
  };

  const updatedPlayers = { ...next.players };
  let foods = next.foods;

  for (const id of ["one", "two"]) {
    const player = {
      ...updatedPlayers[id],
      accumulator: updatedPlayers[id].accumulator + deltaMs * (updatedPlayers[id].boosting ? 2 : 1),
    };

    if (player.accumulator >= BASE_STEP_MS) {
      const steps = Math.min(3, Math.floor(player.accumulator / BASE_STEP_MS));
      let movedPlayer = player;

      for (let step = 0; step < steps; step += 1) {
        const move = movePlayer(movedPlayer, { ...next, players: updatedPlayers, foods });
        movedPlayer = move.player;
        foods = move.foods;
      }

      updatedPlayers[id] = {
        ...movedPlayer,
        accumulator: player.accumulator - steps * BASE_STEP_MS,
      };
    } else {
      updatedPlayers[id] = player;
    }
  }

  next = {
    ...next,
    foods,
    players: updatedPlayers,
  };

  return resolveWinner(next, collisionReport(updatedPlayers, next.board));
}

function drawGame(canvas, game, status) {
  const context = canvas.getContext("2d");
  const { board } = game;
  const width = board.width * CELL_SIZE;
  const height = board.height * CELL_SIZE;
  const pixelRatio = window.devicePixelRatio || 1;

  if (canvas.width !== width * pixelRatio || canvas.height !== height * pixelRatio) {
    canvas.width = width * pixelRatio;
    canvas.height = height * pixelRatio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.fillStyle = "#071018";
  context.fillRect(0, 0, width, height);

  context.strokeStyle = "rgba(255, 255, 255, 0.045)";
  context.lineWidth = 1;
  for (let x = 0; x <= board.width; x += 1) {
    context.beginPath();
    context.moveTo(x * CELL_SIZE + 0.5, 0);
    context.lineTo(x * CELL_SIZE + 0.5, height);
    context.stroke();
  }
  for (let y = 0; y <= board.height; y += 1) {
    context.beginPath();
    context.moveTo(0, y * CELL_SIZE + 0.5);
    context.lineTo(width, y * CELL_SIZE + 0.5);
    context.stroke();
  }

  for (const food of game.foods) {
    const cx = food.x * CELL_SIZE + CELL_SIZE / 2;
    const cy = food.y * CELL_SIZE + CELL_SIZE / 2;
    context.fillStyle = "#ffd166";
    context.beginPath();
    context.arc(cx, cy, CELL_SIZE * 0.34, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "rgba(255, 255, 255, 0.75)";
    context.beginPath();
    context.arc(cx - 2, cy - 2, CELL_SIZE * 0.09, 0, Math.PI * 2);
    context.fill();
  }

  for (const player of [game.players.one, game.players.two]) {
    const body = bodyWithoutTail(player);
    body.forEach((cell, index) => {
      const isHead = index === 0;
      context.fillStyle = isHead ? player.headColor : player.color;
      context.globalAlpha = player.alive ? 1 : 0.35;
      const inset = isHead ? 2 : 3;
      context.fillRect(
        cell.x * CELL_SIZE + inset,
        cell.y * CELL_SIZE + inset,
        CELL_SIZE - inset * 2,
        CELL_SIZE - inset * 2
      );
    });
    context.globalAlpha = 1;
  }

  if (status !== "playing") {
    context.fillStyle = "rgba(2, 6, 10, 0.58)";
    context.fillRect(0, 0, width, height);
  }
}

function StatPanel({ player }) {
  return (
    <section className={`stat-panel ${player.id}`}>
      <div>
        <p className="eyebrow">{player.name}</p>
        <strong>{player.eaten} points</strong>
      </div>
      <div className="stat-grid">
        <span>Length</span>
        <b>{player.length.toFixed(1)}</b>
        <span>Move</span>
        <b>{player.keys}</b>
        <span>Boost</span>
        <b>{player.boostKey}</b>
      </div>
      <div className="boost-line" aria-label={`${player.name} boost meter`}>
        <span style={{ width: `${Math.max(0, Math.min(100, ((player.length - MIN_LENGTH) / START_LENGTH) * 100))}%` }} />
      </div>
    </section>
  );
}

function Overlay({ status, game, onPlay, onResume, onQuit }) {
  if (status === "playing") return null;

  const isMenu = status === "menu";
  const isPaused = status === "paused";
  const isOver = status === "over";
  const title = isMenu
    ? "Two Player Snake"
    : isPaused
      ? "Game Paused"
      : game.winner === "draw"
        ? "Draw"
        : `${PLAYERS[game.winner].name} Wins`;

  return (
    <div className="overlay">
      <div className="dialog">
        <div className="dialog-icon">{isOver ? <Trophy size={32} /> : isPaused ? <CirclePause size={32} /> : <Play size={32} />}</div>
        <h1>{title}</h1>
        {isOver && <p>{game.gameOverReason}</p>}
        {isMenu && <p>WASD vs arrow keys. Hold Space or Enter to boost after your snake is longer than 3.</p>}
        <div className="button-row">
          {isPaused ? (
            <>
              <button className="primary" type="button" onClick={onResume}>
                <Play size={18} />
                Resume
              </button>
              <button type="button" onClick={onQuit}>
                <X size={18} />
                Quit
              </button>
            </>
          ) : (
            <button className="primary" type="button" onClick={onPlay}>
              {isOver ? <RotateCcw size={18} /> : <Play size={18} />}
              {isOver ? "Play Again" : "Play"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function App() {
  const canvasRef = useRef(null);
  const keysRef = useRef(new Set());
  const gameRef = useRef(createGame());
  const audioRef = useRef(null);
  const boostSoundAtRef = useRef(0);
  const rafRef = useRef(0);
  const lastTimeRef = useRef(0);
  const [status, setStatus] = useState("menu");
  const [snapshot, setSnapshot] = useState(gameRef.current);

  const playSound = useCallback((sound) => {
    if (!audioRef.current) audioRef.current = createAudioEngine();
    audioRef.current.play(sound);
  }, []);

  const resetGame = useCallback(() => {
    const next = spawnFood(createGame(), performance.now(), true);
    gameRef.current = next;
    setSnapshot(next);
  }, []);

  const setDirection = useCallback((playerId, direction) => {
    const game = gameRef.current;
    const player = game.players[playerId];
    if (isOpposite(direction, player.direction)) return;

    gameRef.current = {
      ...game,
      players: {
        ...game.players,
        [playerId]: {
          ...player,
          pendingDirection: direction,
        },
      },
    };
  }, []);

  useEffect(() => {
    const down = (event) => {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Enter"].includes(event.code)) {
        event.preventDefault();
      }

      if (event.code === "Escape") {
        setStatus((current) => {
          if (current === "playing") {
            playSound("pause");
            return "paused";
          }
          if (current === "paused") {
            playSound("resume");
            return "playing";
          }
          return current;
        });
        return;
      }

      keysRef.current.add(event.code);

      const keyMap = {
        KeyW: ["one", "up"],
        KeyS: ["one", "down"],
        KeyA: ["one", "left"],
        KeyD: ["one", "right"],
        ArrowUp: ["two", "up"],
        ArrowDown: ["two", "down"],
        ArrowLeft: ["two", "left"],
        ArrowRight: ["two", "right"],
      };
      const mapped = keyMap[event.code];
      if (mapped) setDirection(mapped[0], mapped[1]);
    };

    const up = (event) => {
      keysRef.current.delete(event.code);
    };

    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [playSound, setDirection]);

  useEffect(() => {
    const resize = () => {
      if (status !== "playing" && status !== "paused") return;
      const board = getBoardSize();
      gameRef.current = { ...gameRef.current, board };
      setSnapshot(gameRef.current);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [status]);

  useEffect(() => {
    const loop = (time) => {
      const delta = lastTimeRef.current ? Math.min(70, time - lastTimeRef.current) : 0;
      lastTimeRef.current = time;

      if (status === "playing") {
        const previous = gameRef.current;
        gameRef.current = tickGame(gameRef.current, keysRef.current, delta, time);

        if (gameRef.current.lastFoodSpawnAt !== previous.lastFoodSpawnAt) playSound("spawn");
        if (
          gameRef.current.players.one.eaten > previous.players.one.eaten ||
          gameRef.current.players.two.eaten > previous.players.two.eaten
        ) {
          playSound("eat");
        }
        if (
          (gameRef.current.players.one.boosting || gameRef.current.players.two.boosting) &&
          time - boostSoundAtRef.current > 150
        ) {
          boostSoundAtRef.current = time;
          playSound("boost");
        }
        if (!previous.winner && gameRef.current.winner) {
          playSound("gameOver");
          setStatus("over");
        }
        setSnapshot(gameRef.current);
      }

      if (canvasRef.current) drawGame(canvasRef.current, gameRef.current, status);
      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playSound, status]);

  const startGame = useCallback(() => {
    resetGame();
    keysRef.current.clear();
    lastTimeRef.current = 0;
    boostSoundAtRef.current = 0;
    playSound("start");
    setStatus("playing");
  }, [playSound, resetGame]);

  const resumeGame = useCallback(() => {
    keysRef.current.clear();
    lastTimeRef.current = 0;
    playSound("resume");
    setStatus("playing");
  }, [playSound]);

  const quitGame = useCallback(() => {
    resetGame();
    keysRef.current.clear();
    playSound("pause");
    setStatus("menu");
  }, [playSound, resetGame]);

  const nextFoodSeconds =
    status === "playing" ? Math.ceil(Math.max(0, FOOD_INTERVAL_MS - (performance.now() - snapshot.lastFoodSpawnAt)) / 1000) : 5;

  return (
    <main className="game-shell">
      <div className="hud top">
        <StatPanel player={snapshot.players.one} />
        <div className="center-status">
          <div className="pill">
            <Gauge size={16} />
            Food in {nextFoodSeconds}s
          </div>
          <div className="pill">Esc pauses</div>
        </div>
        <StatPanel player={snapshot.players.two} />
      </div>

      <canvas ref={canvasRef} className="board" aria-label="Two player snake game board" />

      <Overlay status={status} game={snapshot} onPlay={startGame} onResume={resumeGame} onQuit={quitGame} />
    </main>
  );
}

createRoot(document.getElementById("root")).render(<App />);
