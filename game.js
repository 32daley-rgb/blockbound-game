"use strict";

(() => {
  const canvas = document.getElementById("game");
  const fatalError = document.getElementById("fatalError");
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false });

  if (!gl) {
    fatalError.style.display = "block";
    fatalError.textContent = "This browser does not support WebGL. Try a current version of Chrome, Firefox, Safari, or Edge.";
    return;
  }

  const WORLD_RADIUS = 24;
  const WORLD_SIZE = WORLD_RADIUS * 2;
  const REACH = 6;
  const PLAYER_RADIUS = 0.29;
  const PLAYER_HEIGHT = 1.8;
  const STORAGE_KEY = "blockbound-save-v2";
  const blocks = new Map();
  const blockTypes = [
    { name: "Grass", color: "#61b84e", rgb: [0.38, 0.72, 0.3] },
    { name: "Dirt", color: "#96613f", rgb: [0.59, 0.37, 0.23] },
    { name: "Stone", color: "#929da2", rgb: [0.57, 0.62, 0.64] },
    { name: "Wood", color: "#a97745", rgb: [0.66, 0.44, 0.25] },
    { name: "Leaves", color: "#438c48", rgb: [0.26, 0.55, 0.28] },
    { name: "Crystal", color: "#61d8e6", rgb: [0.38, 0.82, 0.88] }
  ];
  const inventory = [30, 50, 40, 20, 25, 8];
  const modes = ["survival", "creative", "adventure", "spectator"];
  const modeNames = {
    survival: "SURVIVAL",
    creative: "CREATIVE",
    adventure: "ADVENTURE",
    spectator: "SPECTATOR"
  };
  const keys = new Set();
  const state = {
    mode: "survival",
    selected: 0,
    started: false,
    yaw: 0,
    pitch: 0,
    lastTime: 0,
    elapsed: 0,
    hungerClock: 0,
    regenClock: 0,
    toastTimer: 0,
    mouseDown: false,
    meshDirty: true,
    health: 100,
    hunger: 100
  };
  const player = { x: 0.5, y: 1, z: 8.5, vy: 0, grounded: false };

  const vertexShader = `
    attribute vec3 aPosition;
    attribute vec3 aColor;
    uniform mat4 uMatrix;
    uniform vec3 uCamera;
    varying vec3 vColor;
    varying float vDistance;
    void main() {
      gl_Position = uMatrix * vec4(aPosition, 1.0);
      vColor = aColor;
      vDistance = distance(aPosition, uCamera);
    }
  `;
  const fragmentShader = `
    precision mediump float;
    uniform vec3 uFog;
    uniform float uLight;
    varying vec3 vColor;
    varying float vDistance;
    void main() {
      float fog = smoothstep(25.0, 62.0, vDistance);
      vec3 lit = vColor * uLight;
      gl_FragColor = vec4(mix(lit, uFog, fog), 1.0);
    }
  `;

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const error = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      throw new Error(error || "Could not compile a game shader.");
    }
    return shader;
  }

  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compileShader(gl.VERTEX_SHADER, vertexShader));
    gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, fragmentShader));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "Could not start the 3D renderer.");
    }
  } catch (error) {
    fatalError.style.display = "block";
    fatalError.textContent = `The 3D renderer could not start: ${error.message}`;
    return;
  }

  gl.useProgram(program);
  const positionAttribute = gl.getAttribLocation(program, "aPosition");
  const colorAttribute = gl.getAttribLocation(program, "aColor");
  const matrixUniform = gl.getUniformLocation(program, "uMatrix");
  const cameraUniform = gl.getUniformLocation(program, "uCamera");
  const fogUniform = gl.getUniformLocation(program, "uFog");
  const lightUniform = gl.getUniformLocation(program, "uLight");
  const worldBuffer = gl.createBuffer();
  const outlineBuffer = gl.createBuffer();
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.CULL_FACE);

  function keyOf(x, y, z) {
    return `${x},${y},${z}`;
  }

  function hash(x, z) {
    const value = Math.sin(x * 127.1 + z * 311.7 + 19.19) * 43758.5453;
    return value - Math.floor(value);
  }

  function terrainHeight(x, z) {
    return Math.floor(
      4 +
      Math.sin(x * 0.22) * 1.25 +
      Math.cos(z * 0.18) * 1.5 +
      Math.sin((x + z) * 0.115) * 1.6 +
      Math.cos((x - z) * 0.075) * 1.2
    );
  }

  function setBlock(x, y, z, id) {
    const key = keyOf(x, y, z);
    if (id) blocks.set(key, id);
    else blocks.delete(key);
    state.meshDirty = true;
  }

  function generateWorld() {
    for (let x = -WORLD_RADIUS; x < WORLD_RADIUS; x++) {
      for (let z = -WORLD_RADIUS; z < WORLD_RADIUS; z++) {
        const top = terrainHeight(x, z);
        for (let y = -3; y <= top; y++) {
          let id = y === top ? 1 : y >= top - 2 ? 2 : 3;
          if (y < top - 3 && hash(x * 2 + y, z * 3 - y) > 0.994) id = 6;
          blocks.set(keyOf(x, y, z), id);
        }
      }
    }

    for (let x = -WORLD_RADIUS + 3; x < WORLD_RADIUS - 3; x += 6) {
      for (let z = -WORLD_RADIUS + 3; z < WORLD_RADIUS - 3; z += 7) {
        if (hash(x, z) < 0.2 || (Math.abs(x) < 5 && Math.abs(z) < 12)) continue;
        const ground = terrainHeight(x, z);
        for (let y = ground + 1; y <= ground + 4; y++) setBlock(x, y, z, 4);
        for (let dy = 2; dy <= 6; dy++) {
          const radius = dy < 5 ? 2 : 1;
          for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
              if (Math.abs(dx) + Math.abs(dz) > radius * 2 + (dy === 6 ? -1 : 0)) continue;
              if (Math.abs(dx) === radius && Math.abs(dz) === radius && dy < 5 && hash(x + dx, z + dz) < .35) continue;
              setBlock(x + dx, ground + dy, z + dz, 5);
            }
          }
        }
      }
    }
  }

  function loadSave() {
    try {
      const save = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (!save) return;
      if (save.edits && typeof save.edits === "object") {
        state.edits = { ...save.edits };
        for (const [key, id] of Object.entries(save.edits)) {
          if (id === null) blocks.delete(key);
          else if (Number.isInteger(id) && id >= 1 && id <= blockTypes.length) blocks.set(key, id);
        }
      }
      if (Array.isArray(save.inventory) && save.inventory.length === inventory.length) {
        save.inventory.forEach((value, index) => {
          if (Number.isInteger(value) && value >= 0) inventory[index] = value;
        });
      }
    } catch (error) {
      console.warn("Blockbound save could not be loaded:", error);
    }
  }

  function saveGame() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        edits: state.edits,
        inventory,
        version: 2
      }));
    } catch (error) {
      showToast("Could not save this world on this device");
      console.warn("Blockbound save could not be written:", error);
    }
  }

  generateWorld();
  state.edits = {};
  loadSave();
  player.y = terrainHeight(0, 8) + 1.01;

  function shaderColor(type, face, x, y, z) {
    const rgb = blockTypes[type - 1].rgb;
    const shadeByFace = face[1] > 0 ? 1.08 : face[1] < 0 ? 0.48 : face[0] !== 0 ? 0.72 : 0.86;
    const variation = 0.95 + hash(x * 7 + y, z * 11 - y) * 0.1;
    return rgb.map(channel => Math.min(1, channel * shadeByFace * variation));
  }

  function appendQuad(vertices, corners, color) {
    const order = [0, 1, 2, 0, 2, 3];
    for (const index of order) vertices.push(...corners[index], ...color);
  }

  const faces = [
    { normal: [1, 0, 0], corners: [[1,0,0],[1,1,0],[1,1,1],[1,0,1]] },
    { normal: [-1, 0, 0], corners: [[0,0,1],[0,1,1],[0,1,0],[0,0,0]] },
    { normal: [0, 1, 0], corners: [[0,1,0],[0,1,1],[1,1,1],[1,1,0]] },
    { normal: [0, -1, 0], corners: [[0,0,1],[0,0,0],[1,0,0],[1,0,1]] },
    { normal: [0, 0, 1], corners: [[1,0,1],[1,1,1],[0,1,1],[0,0,1]] },
    { normal: [0, 0, -1], corners: [[0,0,0],[0,1,0],[1,1,0],[1,0,0]] }
  ];

  function rebuildWorldMesh() {
    const vertices = [];
    for (const [key, type] of blocks) {
      const [x, y, z] = key.split(",").map(Number);
      for (const face of faces) {
        const [nx, ny, nz] = face.normal;
        if (blocks.has(keyOf(x + nx, y + ny, z + nz))) continue;
        const corners = face.corners.map(([cx, cy, cz]) => [x + cx, y + cy, z + cz]);
        appendQuad(vertices, corners, shaderColor(type, face.normal, x, y, z));
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, worldBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    state.vertexCount = vertices.length / 6;
    state.meshDirty = false;
  }

  function perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2);
    const range = 1 / (near - far);
    return new Float32Array([
      f / aspect, 0, 0, 0,
      0, f, 0, 0,
      0, 0, (far + near) * range, -1,
      0, 0, 2 * far * near * range, 0
    ]);
  }

  function viewMatrix(eye, yaw, pitch) {
    const cp = Math.cos(pitch);
    const forward = [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
    const right = [Math.cos(yaw), 0, Math.sin(yaw)];
    const up = [
      right[1] * forward[2] - right[2] * forward[1],
      right[2] * forward[0] - right[0] * forward[2],
      right[0] * forward[1] - right[1] * forward[0]
    ];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    return new Float32Array([
      right[0], up[0], -forward[0], 0,
      right[1], up[1], -forward[1], 0,
      right[2], up[2], -forward[2], 0,
      -dot(right, eye), -dot(up, eye), dot(forward, eye), 1
    ]);
  }

  function multiplyMatrices(a, b) {
    const out = new Float32Array(16);
    for (let column = 0; column < 4; column++) {
      for (let row = 0; row < 4; row++) {
        out[column * 4 + row] =
          a[row] * b[column * 4] +
          a[4 + row] * b[column * 4 + 1] +
          a[8 + row] * b[column * 4 + 2] +
          a[12 + row] * b[column * 4 + 3];
      }
    }
    return out;
  }

  function collidesAt(x, y, z) {
    if (x < -WORLD_RADIUS || x >= WORLD_RADIUS || z < -WORLD_RADIUS || z >= WORLD_RADIUS) return true;
    const minX = Math.floor(x - PLAYER_RADIUS + 0.001);
    const maxX = Math.floor(x + PLAYER_RADIUS - 0.001);
    const minY = Math.floor(y + 0.001);
    const maxY = Math.floor(y + PLAYER_HEIGHT - 0.001);
    const minZ = Math.floor(z - PLAYER_RADIUS + 0.001);
    const maxZ = Math.floor(z + PLAYER_RADIUS - 0.001);
    for (let bx = minX; bx <= maxX; bx++) {
      for (let by = minY; by <= maxY; by++) {
        for (let bz = minZ; bz <= maxZ; bz++) {
          if (blocks.has(keyOf(bx, by, bz))) return true;
        }
      }
    }
    return false;
  }

  function moveAxis(axis, amount) {
    if (!amount) return true;
    const steps = Math.max(1, Math.ceil(Math.abs(amount) / 0.08));
    const increment = amount / steps;
    for (let i = 0; i < steps; i++) {
      player[axis] += increment;
      if (collidesAt(player.x, player.y, player.z)) {
        player[axis] -= increment;
        return false;
      }
    }
    return true;
  }

  function respawn() {
    player.x = 0.5;
    player.z = 8.5;
    player.y = terrainHeight(0, 8) + 1.01;
    player.vy = 0;
    player.grounded = false;
  }

  function movePlayer(dt) {
    const spectator = state.mode === "spectator";
    const flying = spectator || state.mode === "creative";
    const speed = state.mode === "creative" ? 8 : 5.2;
    const forwardX = Math.sin(state.yaw);
    const forwardZ = -Math.cos(state.yaw);
    const rightX = Math.cos(state.yaw);
    const rightZ = Math.sin(state.yaw);
    let moveX = 0;
    let moveZ = 0;
    if (keys.has("w") || keys.has("arrowup")) { moveX += forwardX; moveZ += forwardZ; }
    if (keys.has("s") || keys.has("arrowdown")) { moveX -= forwardX; moveZ -= forwardZ; }
    if (keys.has("d") || keys.has("arrowright")) { moveX += rightX; moveZ += rightZ; }
    if (keys.has("a") || keys.has("arrowleft")) { moveX -= rightX; moveZ -= rightZ; }
    const length = Math.hypot(moveX, moveZ) || 1;
    moveX = moveX / length * speed * dt;
    moveZ = moveZ / length * speed * dt;

    if (!spectator) {
      moveAxis("x", moveX);
      moveAxis("z", moveZ);
    } else {
      player.x += moveX;
      player.z += moveZ;
    }

    if (flying) {
      const vertical = (keys.has(" ") ? 1 : 0) - (keys.has("shift") ? 1 : 0);
      if (spectator) player.y += vertical * speed * dt;
      else moveAxis("y", vertical * speed * dt);
      player.y = Math.max(-2, Math.min(30, player.y));
      player.vy = 0;
      player.grounded = false;
      return;
    }

    if (keys.has(" ") && player.grounded) {
      player.vy = 8.2;
      player.grounded = false;
    }
    player.vy -= 23 * dt;
    player.grounded = false;
    if (!moveAxis("y", player.vy * dt)) {
      if (player.vy < 0) player.grounded = true;
      player.vy = 0;
    }
    if (player.y < -12) {
      respawn();
      state.health = Math.max(1, state.health - 25);
      showToast("You fell. Back to the starting point.");
    }
  }

  function raycast() {
    const cp = Math.cos(state.pitch);
    const direction = [
      Math.sin(state.yaw) * cp,
      Math.sin(state.pitch),
      -Math.cos(state.yaw) * cp
    ];
    const origin = [player.x, player.y + 1.58, player.z];
    const cell = origin.map(Math.floor);
    const step = direction.map(value => value >= 0 ? 1 : -1);
    const delta = direction.map(value => value === 0 ? Infinity : Math.abs(1 / value));
    const max = direction.map((value, axis) => {
      if (value === 0) return Infinity;
      const edge = value >= 0 ? cell[axis] + 1 : cell[axis];
      return (edge - origin[axis]) / value;
    });
    let previous = [...cell];
    let distance = 0;

    for (let i = 0; i < 160 && distance <= REACH; i++) {
      const id = blocks.get(keyOf(cell[0], cell[1], cell[2]));
      if (id) return { x: cell[0], y: cell[1], z: cell[2], id, previous };
      previous = [...cell];
      let axis = 0;
      if (max[1] < max[axis]) axis = 1;
      if (max[2] < max[axis]) axis = 2;
      distance = max[axis];
      cell[axis] += step[axis];
      max[axis] += delta[axis];
    }
    return null;
  }

  function showToast(text) {
    const toast = document.getElementById("toast");
    toast.textContent = text;
    toast.classList.add("visible");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove("visible"), 1500);
  }

  function renderHotbar() {
    const hotbar = document.getElementById("hotbar");
    hotbar.replaceChildren();
    blockTypes.forEach((type, index) => {
      const slot = document.createElement("button");
      slot.className = `slot${state.selected === index ? " selected" : ""}`;
      slot.type = "button";
      slot.title = `${index + 1}: ${type.name}`;
      slot.setAttribute("aria-label", `${type.name}, ${state.mode === "creative" ? "unlimited" : inventory[index]} available`);

      const key = document.createElement("span");
      key.className = "slot-key";
      key.textContent = index + 1;
      const icon = document.createElement("span");
      icon.className = "slot-icon";
      icon.style.background = type.color;
      const count = document.createElement("span");
      count.className = "slot-count";
      count.textContent = state.mode === "creative" ? "∞" : inventory[index];
      slot.append(key, icon, count);
      slot.addEventListener("click", event => {
        event.stopPropagation();
        state.selected = index;
        renderHotbar();
      });
      hotbar.append(slot);
    });
  }

  function updateHUD() {
    document.getElementById("modeName").textContent = modeNames[state.mode];
    document.getElementById("healthValue").textContent = state.mode === "creative" || state.mode === "spectator" ? "∞" : Math.ceil(state.health);
    document.getElementById("hungerValue").textContent = state.mode === "creative" || state.mode === "spectator" ? "∞" : Math.ceil(state.hunger);
    document.getElementById("healthBar").style.width = `${state.health}%`;
    document.getElementById("hungerBar").style.width = `${state.hunger}%`;
    document.getElementById("position").textContent = `${Math.floor(player.x)}, ${Math.floor(player.z)}`;
    document.querySelectorAll("[data-mode]").forEach(button => {
      button.classList.toggle("active", button.dataset.mode === state.mode);
    });
  }

  function setMode(mode) {
    if (!modes.includes(mode) || state.mode === mode) return;
    state.mode = mode;
    renderHotbar();
    updateHUD();
    document.getElementById("modeMenu").classList.remove("open");
    showToast(`${mode[0].toUpperCase()}${mode.slice(1)} mode`);
  }

  function placeOrMine(button) {
    if (!state.started || state.mode === "spectator") return;
    if (state.mode === "adventure") {
      showToast("Adventure mode does not allow block changes");
      return;
    }
    const target = raycast();
    if (!target) return;

    if (button === 0) {
      if (state.mode !== "creative") inventory[target.id - 1]++;
      setBlock(target.x, target.y, target.z, 0);
      state.edits[keyOf(target.x, target.y, target.z)] = null;
      saveGame();
      renderHotbar();
      return;
    }

    if (button !== 2) return;
    if (state.mode !== "creative" && inventory[state.selected] <= 0) {
      showToast("No blocks of that type remain");
      return;
    }
    const [x, y, z] = target.previous;
    if (blocks.has(keyOf(x, y, z))) return;
    if (
      x + 1 > player.x - PLAYER_RADIUS && x < player.x + PLAYER_RADIUS &&
      y + 1 > player.y && y < player.y + PLAYER_HEIGHT &&
      z + 1 > player.z - PLAYER_RADIUS && z < player.z + PLAYER_RADIUS
    ) {
      showToast("You cannot place a block inside yourself");
      return;
    }
    const id = state.selected + 1;
    setBlock(x, y, z, id);
    state.edits[keyOf(x, y, z)] = id;
    if (state.mode !== "creative") inventory[state.selected]--;
    saveGame();
    renderHotbar();
  }

  function startGame() {
    if (state.started) return;
    state.started = true;
    document.getElementById("startScreen").classList.add("hidden");
    canvas.focus({ preventScroll: true });
    if (canvas.requestPointerLock && !matchMedia("(pointer: coarse)").matches) {
      try {
        const request = canvas.requestPointerLock();
        if (request && request.catch) request.catch(() => showToast("Drag to look around"));
      } catch {
        showToast("Drag to look around");
      }
    }
  }

  function moveLook(deltaX, deltaY) {
    state.yaw += deltaX * 0.0022;
    state.pitch = Math.max(-1.48, Math.min(1.48, state.pitch - deltaY * 0.0022));
  }

  function drawOutline(target, matrix) {
    if (!target || state.mode === "spectator") return;
    const x = target.x - 0.002, y = target.y - 0.002, z = target.z - 0.002;
    const corners = [
      [x,y,z],[x+1.004,y,z],[x+1.004,y+1.004,z],[x,y+1.004,z],
      [x,y,z+1.004],[x+1.004,y,z+1.004],[x+1.004,y+1.004,z+1.004],[x,y+1.004,z+1.004]
    ];
    const edges = [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]];
    const data = [];
    for (const [a, b] of edges) {
      data.push(...corners[a], 1, 1, 1, ...corners[b], 1, 1, 1);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, outlineBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.DYNAMIC_DRAW);
    gl.vertexAttribPointer(positionAttribute, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(colorAttribute, 3, gl.FLOAT, false, 24, 12);
    gl.uniformMatrix4fv(matrixUniform, false, matrix);
    gl.drawArrays(gl.LINES, 0, data.length / 6);
  }

  function drawScene() {
    const width = Math.max(1, Math.floor(innerWidth * Math.min(devicePixelRatio || 1, 1.5)));
    const height = Math.max(1, Math.floor(innerHeight * Math.min(devicePixelRatio || 1, 1.5)));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }

    const daylight = (Math.sin(state.elapsed * 0.025) + 1) * 0.5;
    const fog = [
      0.055 + daylight * 0.36,
      0.10 + daylight * 0.48,
      0.13 + daylight * 0.58
    ];
    gl.clearColor(fog[0], fog[1], fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniform3fv(fogUniform, fog);
    gl.uniform1f(lightUniform, 0.7 + daylight * 0.3);

    const eye = [player.x, player.y + 1.62, player.z];
    const projection = perspective(Math.PI / 3, width / height, 0.08, 100);
    const view = viewMatrix(eye, state.yaw, state.pitch);
    const matrix = multiplyMatrices(projection, view);
    gl.uniform3fv(cameraUniform, eye);
    gl.uniformMatrix4fv(matrixUniform, false, matrix);
    if (state.meshDirty) rebuildWorldMesh();

    gl.bindBuffer(gl.ARRAY_BUFFER, worldBuffer);
    gl.vertexAttribPointer(positionAttribute, 3, gl.FLOAT, false, 24, 0);
    gl.vertexAttribPointer(colorAttribute, 3, gl.FLOAT, false, 24, 12);
    gl.enableVertexAttribArray(positionAttribute);
    gl.enableVertexAttribArray(colorAttribute);
    gl.drawArrays(gl.TRIANGLES, 0, state.vertexCount);

    drawOutline(raycast(), matrix);
    const percent = Math.floor((state.elapsed % 120) / 120 * 100);
    document.getElementById("worldTime").textContent = percent < 25 || percent > 75 ? "DAY" : "DUSK";
  }

  function update(dt) {
    state.elapsed += dt;
    movePlayer(dt);
    if (state.mode === "survival") {
      state.hungerClock += dt;
      if (state.hungerClock >= 28) {
        state.hungerClock = 0;
        state.hunger = Math.max(0, state.hunger - 1);
        if (state.hunger === 0) state.health = Math.max(0, state.health - 2);
      }
      if (state.hunger >= 85 && state.health < 100) {
        state.regenClock += dt;
        if (state.regenClock >= 12) {
          state.regenClock = 0;
          state.health = Math.min(100, state.health + 1);
          state.hunger = Math.max(0, state.hunger - 1);
        }
      }
      if (state.health <= 0) {
        respawn();
        state.health = 100;
        state.hunger = 100;
        showToast("You woke up at your starting point");
      }
    }
    updateHUD();
  }

  function frame(time) {
    const dt = state.lastTime ? Math.min((time - state.lastTime) / 1000, 0.05) : 0;
    state.lastTime = time;
    update(dt);
    drawScene();
    requestAnimationFrame(frame);
  }

  document.getElementById("playButton").addEventListener("click", startGame);
  canvas.addEventListener("click", () => {
    if (!state.started) startGame();
  });
  canvas.addEventListener("mousedown", event => {
    if (!state.started) return;
    state.mouseDown = true;
    if (document.pointerLockElement !== canvas) {
      canvas.focus({ preventScroll: true });
      if (!matchMedia("(pointer: coarse)").matches) {
        placeOrMine(event.button);
        canvas.requestPointerLock?.();
      }
      return;
    }
    placeOrMine(event.button);
  });
  document.addEventListener("mouseup", () => { state.mouseDown = false; });
  canvas.addEventListener("mousemove", event => {
    if (document.pointerLockElement === canvas) {
      moveLook(event.movementX, event.movementY);
    } else if (state.mouseDown && state.started) {
      moveLook(event.movementX, event.movementY);
    }
  });
  let touchLook = null;
  canvas.addEventListener("pointerdown", event => {
    if (event.pointerType === "touch" && state.started) {
      touchLook = [event.clientX, event.clientY];
      canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerType !== "touch" || !touchLook) return;
    moveLook(event.clientX - touchLook[0], event.clientY - touchLook[1]);
    touchLook = [event.clientX, event.clientY];
  });
  canvas.addEventListener("pointerup", () => { touchLook = null; });
  canvas.addEventListener("pointercancel", () => { touchLook = null; });
  canvas.addEventListener("contextmenu", event => event.preventDefault());
  document.addEventListener("pointerlockchange", () => {
    if (document.pointerLockElement !== canvas && state.started) {
      showToast("Paused — click the world to resume");
    }
  });
  document.addEventListener("pointerlockerror", () => showToast("Drag to look around"));

  document.addEventListener("keydown", event => {
    const key = event.key.toLowerCase();
    if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(key)) event.preventDefault();
    keys.add(key);
    if (!state.started || event.repeat) return;
    if (/^[1-6]$/.test(key)) {
      state.selected = Number(key) - 1;
      renderHotbar();
    } else if (key === "m") {
      document.getElementById("modeMenu").classList.toggle("open");
    }
  });
  document.addEventListener("keyup", event => keys.delete(event.key.toLowerCase()));
  window.addEventListener("blur", () => keys.clear());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) keys.clear();
  });

  document.querySelectorAll("[data-mode]").forEach(button => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });
  document.getElementById("modeMenuButton").addEventListener("click", () => {
    document.getElementById("modeMenu").classList.toggle("open");
  });
  document.getElementById("closeModeMenu").addEventListener("click", () => {
    document.getElementById("modeMenu").classList.remove("open");
  });

  for (const button of document.querySelectorAll(".touch-key")) {
    const key = button.dataset.key;
    button.addEventListener("pointerdown", event => {
      event.preventDefault();
      keys.add(key);
      button.setPointerCapture(event.pointerId);
    });
    const release = () => keys.delete(key);
    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  }

  window.addEventListener("resize", () => {
    canvas.width = 0;
  });
  window.addEventListener("beforeunload", saveGame);
  renderHotbar();
  updateHUD();
  requestAnimationFrame(frame);
})();
