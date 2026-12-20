
"use strict";

// ==========================================
// 1. DOM ELEMENTS
// ==========================================

const canvas = document.getElementById("physicsCanvas");
const ctx = canvas.getContext("2d");

const arena = document.getElementById("arena");
const emptyMessage = document.getElementById("emptyMessage");

const connectionDot = document.getElementById("connectionDot");
const connectionStatus = document.getElementById("connectionStatus");

const windowIdElement = document.getElementById("windowId");
const peerIdElement = document.getElementById("peerId");
const windowPositionElement = document.getElementById("windowPosition");
const ballStatusElement = document.getElementById("ballStatus");

const spawnBtn = document.getElementById("spawnBtn");
const resetBtn = document.getElementById("resetBtn");
const controlMessage = document.getElementById("controlMessage");

// ==========================================
// 2. WINDOW AND CHANNEL SETUP
// ==========================================

const WINDOW_ID = crypto.randomUUID();
const CHANNEL_NAME = "portaltab-sync-v2";
const channel = new BroadcastChannel(CHANNEL_NAME);

const HEARTBEAT_INTERVAL = 250;
const PEER_TIMEOUT = 1200;
const EDGE_TOLERANCE = 45;
const MAX_FRAME_TIME = 0.032;

windowIdElement.textContent = WINDOW_ID.slice(0, 8);

// ==========================================
// 3. SHARED STATE
// ==========================================

let ball = null;
let pendingHandoff = null;

const peers = new Map();
const receivedHandoffs = new Set();

let activeLeftPeer = null;
let activeRightPeer = null;

let lastFrameTime = 0;
let animationFrameId = null;
let heartbeatTimer = null;
let peerCheckTimer = null;
let handoffTimeout = null;

let isDragging = false;
let dragPointerId = null;
let dragStart = null;
let pointerPosition = null;

let isClosing = false;
let isInitialized = false;

// ==========================================
// 4. CANVAS SIZE
// ==========================================

let arenaWidth = 0;
let arenaHeight = 0;

function resizeCanvas() {
  const rect = arena.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  arenaWidth = rect.width;
  arenaHeight = rect.height;

  canvas.width = Math.round(arenaWidth * dpr);
  canvas.height = Math.round(arenaHeight * dpr);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (ball) {
    ball.x = Math.max(
      ball.radius,
      Math.min(arenaWidth - ball.radius, ball.x)
    );

    ball.y = Math.max(
      ball.radius,
      Math.min(arenaHeight - ball.radius, ball.y)
    );
  }

  draw();
}

// ==========================================
// 5. WINDOW BOUNDS
// ==========================================

function getWindowBounds() {
  const chromeOffsetY = window.outerHeight - window.innerHeight;

  return {
    id: WINDOW_ID,
    x: window.screenX,
    y: window.screenY + chromeOffsetY,
    width: window.innerWidth,
    height: window.innerHeight,
    timestamp: Date.now()
  };
}

// ==========================================
// 6. PEER HEARTBEAT
// ==========================================

function broadcastHeartbeat() {
  if (isClosing) return;

  channel.postMessage({
    type: "HEARTBEAT",
    id: WINDOW_ID,
    bounds: getWindowBounds(),
    hasBall: Boolean(ball || pendingHandoff),
    timestamp: Date.now()
  });

  const bounds = getWindowBounds();

  windowPositionElement.textContent =
    `${Math.round(bounds.x)}, ${Math.round(bounds.y)}`;
}

// ==========================================
// 7. RECEIVE MESSAGES
// ==========================================

channel.addEventListener("message", (event) => {
  const message = event.data;

  if (!message || message.id === WINDOW_ID) return;

  switch (message.type) {
    case "HEARTBEAT":
      handleHeartbeat(message);
      break;

    case "BYE":
      peers.delete(message.id);
      updatePeerStatus();
      break;

    case "HANDOFF":
      receiveHandoff(message);
      break;

    case "HANDOFF_ACK":
      handleHandoffAck(message);
      break;

    case "HANDOFF_REJECT":
      handleHandoffReject(message);
      break;

    case "SPAWN_REQUEST":
      handleSpawnRequest(message);
      break;

    case "RESET":
      ball = null;
      cancelPendingHandoff();
      updateBallUI();
      break;
  }
});

// ==========================================
// 8. HEARTBEAT HANDLER
// ==========================================

function handleHeartbeat(message) {
  if (!message.bounds) return;

  peers.set(message.id, {
    id: message.id,
    bounds: message.bounds,
    hasBall: Boolean(message.hasBall),
    lastSeen: Date.now()
  });

  updatePeerStatus();
}

// ==========================================
// 9. FIND NEIGHBOR WINDOWS
// ==========================================

function findNeighbors() {
  const own = getWindowBounds();

  let left = null;
  let right = null;

  for (const peer of peers.values()) {
    const other = peer.bounds;

    if (!other) continue;

    const overlapTop = Math.max(own.y, other.y);
    const overlapBottom = Math.min(
      own.y + own.height,
      other.y + other.height
    );

    const hasVerticalOverlap = overlapBottom > overlapTop;

    if (!hasVerticalOverlap) continue;

    const gapRight = other.x - (own.x + own.width);
    const gapLeft = own.x - (other.x + other.width);

    if (
      Math.abs(gapRight) <= EDGE_TOLERANCE &&
      (!right || gapRight < right.gap)
    ) {
      right = {
        id: peer.id,
        bounds: other,
        gap: gapRight,
        overlapTop,
        overlapBottom
      };
    }

    if (
      Math.abs(gapLeft) <= EDGE_TOLERANCE &&
      (!left || gapLeft < left.gap)
    ) {
      left = {
        id: peer.id,
        bounds: other,
        gap: gapLeft,
        overlapTop,
        overlapBottom
      };
    }
  }

  activeLeftPeer = left;
  activeRightPeer = right;

  updatePortalVisuals();
}

// ==========================================
// 10. UPDATE CONNECTION UI
// ==========================================

function updatePeerStatus() {
  const now = Date.now();

  for (const [id, peer] of peers.entries()) {
    if (now - peer.lastSeen > PEER_TIMEOUT) {
      peers.delete(id);
    }
  }

  findNeighbors();

  const connectedPeers = peers.size > 0;

  connectionDot.classList.toggle("connected", connectedPeers);

  connectionStatus.textContent = connectedPeers
    ? `${peers.size} peer${peers.size > 1 ? "s" : ""} connected`
    : "Waiting for another window";

  const nearestPeer = activeRightPeer || activeLeftPeer;

  peerIdElement.textContent = nearestPeer
    ? nearestPeer.id.slice(0, 8)
    : "None";

  updateBallUI();
  updateSpawnControl();
}

// ==========================================
// 11. PORTAL EDGE VISUALS
// ==========================================

function updatePortalVisuals() {
  arena.classList.toggle("portal-left", Boolean(activeLeftPeer));
  arena.classList.toggle("portal-right", Boolean(activeRightPeer));
}

// ==========================================
// 12. SINGLE SPAWN AUTHORITY
// ==========================================

function getLeaderId() {
  const ids = [WINDOW_ID, ...peers.keys()];
  ids.sort();

  return ids[0];
}

function updateSpawnControl() {
  const leaderId = getLeaderId();
  const isLeader = leaderId === WINDOW_ID;

  if (ball || pendingHandoff) {
    spawnBtn.disabled = true;
    controlMessage.textContent = "A ball is already active.";
    return;
  }

  spawnBtn.disabled = false;

  controlMessage.textContent = isLeader
    ? "This window controls ball spawning."
    : "Spawn requests are handled by the connected leader.";
}

function handleSpawnRequest(message) {
  if (getLeaderId() !== WINDOW_ID) return;

  if (ball || pendingHandoff) {
    channel.postMessage({
      type: "SPAWN_DENIED",
      id: WINDOW_ID,
      targetId: message.id
    });

    return;
  }

  createBall();
}

function spawnBall() {
  if (ball || pendingHandoff) return;

  const leaderId = getLeaderId();

  if (leaderId === WINDOW_ID) {
    createBall();
  } else {
    channel.postMessage({
      type: "SPAWN_REQUEST",
      id: WINDOW_ID,
      targetId: leaderId
    });

    controlMessage.textContent = "Spawn request sent to leader.";
  }
}

// ==========================================
// 13. CREATE AND RESET BALL
// ==========================================

function createBall(data = {}) {
  if (ball || pendingHandoff) return;

  ball = {
    x: data.x ?? arenaWidth / 2,
    y: data.y ?? arenaHeight / 2,
    vx: data.vx ?? 0,
    vy: data.vy ?? 0,
    radius: data.radius ?? 13,
    color: data.color ?? "#75a5ff"
  };

  updateBallUI();
}

function resetBall() {
  channel.postMessage({
    type: "RESET",
    id: WINDOW_ID
  });

  ball = null;
  cancelPendingHandoff();
  updateBallUI();
}

function updateBallUI() {
  const hasActiveBall = Boolean(ball || pendingHandoff);

  emptyMessage.classList.toggle("hidden", hasActiveBall);

  ballStatusElement.textContent = ball
    ? "Active"
    : pendingHandoff
      ? "Transferring..."
      : "No ball";

  updateSpawnControl();
}

// ==========================================
// 14. DRAW BALL
// ==========================================

function draw() {
  ctx.clearRect(0, 0, arenaWidth, arenaHeight);

  if (!ball) return;

  ctx.save();

  ctx.shadowColor = ball.color;
  ctx.shadowBlur = 22;

  const gradient = ctx.createRadialGradient(
    ball.x - 4,
    ball.y - 5,
    1,
    ball.x,
    ball.y,
    ball.radius
  );

  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(0.35, ball.color);
  gradient.addColorStop(1, "#3155a8");

  ctx.beginPath();
  ctx.arc(ball.x, ball.y, ball.radius, 0, Math.PI * 2);
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.restore();
}

// ==========================================
// 15. FIND PORTAL TARGET
// ==========================================

function getPortalTarget(direction) {
  const candidate = direction === "right"
    ? activeRightPeer
    : activeLeftPeer;

  if (!candidate || !ball) return null;

  const own = getWindowBounds();
  const ballScreenY = own.y + ball.y;

  if (
    ballScreenY < candidate.overlapTop ||
    ballScreenY > candidate.overlapBottom
  ) {
    return null;
  }

  return candidate;
}

// ==========================================
// 16. HANDOFF BALL
// ==========================================

function handoffBall(target, direction) {
  if (!ball || pendingHandoff) return;

  const ownBounds = getWindowBounds();

  const ballData = {
    x: ball.x,
    y: ball.y,
    vx: ball.vx,
    vy: ball.vy,
    radius: ball.radius,
    color: ball.color
  };

  const sharedScreenY = ownBounds.y + ball.y;
  const handoffId = crypto.randomUUID();

  pendingHandoff = {
    handoffId,
    ballData,
    targetId: target.id
  };

  const message = {
    type: "HANDOFF",
    id: WINDOW_ID,
    targetId: target.id,
    handoffId,
    ball: ballData,
    sharedScreenY,
    direction,
    timestamp: Date.now()
  };

  // Remove local ownership before sending.
  ball = null;
  updateBallUI();

  channel.postMessage(message);

  handoffTimeout = setTimeout(() => {
    if (
      pendingHandoff &&
      pendingHandoff.handoffId === handoffId
    ) {
      ball = pendingHandoff.ballData;
      pendingHandoff = null;
      updateBallUI();
    }
  }, 1500);
}

// ==========================================
// 17. RECEIVE HANDOFF
// ==========================================

function receiveHandoff(message) {
  if (message.targetId !== WINDOW_ID) return;

  if (receivedHandoffs.has(message.handoffId)) {
    channel.postMessage({
      type: "HANDOFF_ACK",
      id: WINDOW_ID,
      targetId: message.id,
      handoffId: message.handoffId
    });

    return;
  }

  if (ball || pendingHandoff || !message.ball) {
    channel.postMessage({
      type: "HANDOFF_REJECT",
      id: WINDOW_ID,
      targetId: message.id,
      handoffId: message.handoffId
    });

    return;
  }

  receivedHandoffs.add(message.handoffId);

  const ownBounds = getWindowBounds();

  const correctedY = message.sharedScreenY - ownBounds.y;

  const radius = message.ball.radius;

  let correctedX = message.ball.x;

  if (message.direction === "right") {
    correctedX = radius + 2;
  } else {
    correctedX = arenaWidth - radius - 2;
  }

  ball = {
    ...message.ball,
    x: correctedX,
    y: Math.max(
      radius,
      Math.min(arenaHeight - radius, correctedY)
    )
  };

  updateBallUI();

  channel.postMessage({
    type: "HANDOFF_ACK",
    id: WINDOW_ID,
    targetId: message.id,
    handoffId: message.handoffId
  });

  // Keep the duplicate protection set bounded.
  if (receivedHandoffs.size > 100) {
    const oldest = receivedHandoffs.values().next().value;
    receivedHandoffs.delete(oldest);
  }
}

// ==========================================
// 18. HANDOFF ACKNOWLEDGEMENT
// ==========================================

function handleHandoffAck(message) {
  if (
    !pendingHandoff ||
    message.targetId !== WINDOW_ID ||
    message.handoffId !== pendingHandoff.handoffId
  ) {
    return;
  }

  clearTimeout(handoffTimeout);

  pendingHandoff = null;
  updateBallUI();
}

function handleHandoffReject(message) {
  if (
    !pendingHandoff ||
    message.targetId !== WINDOW_ID ||
    message.handoffId !== pendingHandoff.handoffId
  ) {
    return;
  }

  clearTimeout(handoffTimeout);

  ball = pendingHandoff.ballData;
  pendingHandoff = null;

  updateBallUI();
}

function cancelPendingHandoff() {
  if (handoffTimeout) {
    clearTimeout(handoffTimeout);
    handoffTimeout = null;
  }

  pendingHandoff = null;
}

// ==========================================
// 19. PHYSICS
// ==========================================

function updatePhysics(deltaTime) {
  if (!ball || isDragging) return;

  ball.x += ball.vx * deltaTime;
  ball.y += ball.vy * deltaTime;

  // Slight air resistance.
  const friction = Math.pow(0.999, deltaTime * 60);

  ball.vx *= friction;
  ball.vy *= friction;

  // Top and bottom collisions.
  if (ball.y - ball.radius <= 0) {
    ball.y = ball.radius;
    ball.vy = Math.abs(ball.vy) * 0.88;
  }

  if (ball.y + ball.radius >= arenaHeight) {
    ball.y = arenaHeight - ball.radius;
    ball.vy = -Math.abs(ball.vy) * 0.88;
  }

  // Right edge.
  if (ball.x + ball.radius >= arenaWidth) {
    const target = getPortalTarget("right");

    if (target) {
      handoffBall(target, "right");
      return;
    }

    ball.x = arenaWidth - ball.radius;
    ball.vx = -Math.abs(ball.vx) * 0.88;
  }

  // Left edge.
  if (ball.x - ball.radius <= 0) {
    const target = getPortalTarget("left");

    if (target) {
      handoffBall(target, "left");
      return;
    }

    ball.x = ball.radius;
    ball.vx = Math.abs(ball.vx) * 0.88;
  }

  // Stop tiny movements.
  if (Math.abs(ball.vx) < 2) ball.vx = 0;
  if (Math.abs(ball.vy) < 2) ball.vy = 0;
}

// ==========================================
// 20. POINTER DRAG AND FLICK
// ==========================================

function getPointerPosition(event) {
  const rect = canvas.getBoundingClientRect();

  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top
  };
}

canvas.addEventListener("pointerdown", (event) => {
  if (!ball || pendingHandoff) return;

  const position = getPointerPosition(event);

  const dx = position.x - ball.x;
  const dy = position.y - ball.y;

  const distance = Math.sqrt(dx * dx + dy * dy);

  if (distance > ball.radius + 12) return;

  isDragging = true;
  dragPointerId = event.pointerId;

  dragStart = {
    x: position.x,
    y: position.y,
    time: performance.now()
  };

  pointerPosition = position;

  ball.vx = 0;
  ball.vy = 0;

  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener("pointermove", (event) => {
  if (!isDragging || event.pointerId !== dragPointerId || !ball) {
    return;
  }

  pointerPosition = getPointerPosition(event);

  ball.x = Math.max(
    ball.radius,
    Math.min(arenaWidth - ball.radius, pointerPosition.x)
  );

  ball.y = Math.max(
    ball.radius,
    Math.min(arenaHeight - ball.radius, pointerPosition.y)
  );
});

function finishDrag(event) {
  if (!isDragging || !ball) return;

  if (event && event.pointerId !== dragPointerId) return;

  const endPosition = event
    ? getPointerPosition(event)
    : pointerPosition;

  const elapsed = Math.max(
    16,
    performance.now() - dragStart.time
  );

  const dx = endPosition.x - dragStart.x;
  const dy = endPosition.y - dragStart.y;

  const speedFactor = 0.35;

  ball.vx = (dx / elapsed) * 1000 * speedFactor;
  ball.vy = (dy / elapsed) * 1000 * speedFactor;

  const speed = Math.hypot(ball.vx, ball.vy);
  const maxSpeed = 900;

  if (speed > maxSpeed) {
    const scale = maxSpeed / speed;
    ball.vx *= scale;
    ball.vy *= scale;
  }

  isDragging = false;
  dragPointerId = null;
  dragStart = null;
  pointerPosition = null;
}

canvas.addEventListener("pointerup", finishDrag);
canvas.addEventListener("pointercancel", finishDrag);

canvas.addEventListener("lostpointercapture", () => {
  if (isDragging) finishDrag();
});

// ==========================================
// 21. ANIMATION LOOP
// ==========================================

function animate(timestamp) {
  if (isClosing) return;

  if (!lastFrameTime) {
    lastFrameTime = timestamp;
  }

  let deltaTime = (timestamp - lastFrameTime) / 1000;

  deltaTime = Math.min(deltaTime, MAX_FRAME_TIME);

  lastFrameTime = timestamp;

  updatePhysics(deltaTime);
  draw();

  animationFrameId = requestAnimationFrame(animate);
}

// ==========================================
// 22. BUTTON EVENTS
// ==========================================

spawnBtn.addEventListener("click", spawnBall);
resetBtn.addEventListener("click", resetBall);

// ==========================================
// 23. RESIZE AND WINDOW EVENTS
// ==========================================

window.addEventListener("resize", () => {
  resizeCanvas();
  broadcastHeartbeat();
});

window.addEventListener("beforeunload", () => {
  isClosing = true;

  channel.postMessage({
    type: "BYE",
    id: WINDOW_ID
  });

  clearInterval(heartbeatTimer);
  clearInterval(peerCheckTimer);

  clearTimeout(handoffTimeout);

  if (animationFrameId !== null) {
    cancelAnimationFrame(animationFrameId);
  }

  channel.close();
});

// ==========================================
// 24. INITIALIZE
// ==========================================

function initialize() {
  if (isInitialized) return;

  isInitialized = true;

  resizeCanvas();

  broadcastHeartbeat();

  heartbeatTimer = setInterval(
    broadcastHeartbeat,
    HEARTBEAT_INTERVAL
  );

  peerCheckTimer = setInterval(
    updatePeerStatus,
    200
  );

  animationFrameId = requestAnimationFrame(animate);

  updatePeerStatus();
  updateBallUI();

  console.log("PortalTab initialized.");
  console.log("Window ID:", WINDOW_ID);
  console.log("BroadcastChannel:", CHANNEL_NAME);
}

initialize();
