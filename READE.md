
# PortalTab — Cross-Window Physics Handoff

A two-window physics sandbox built using HTML, CSS, Vanilla JavaScript, HTML5 Canvas, and the BroadcastChannel API.

PortalTab allows a moving ball to travel between two separate browser windows placed side by side, preserving its vertical screen position and velocity during the handoff.

## Features

- HTML5 Canvas-based physics simulation.
- Click-and-flick ball launching.
- Delta-time physics using requestAnimationFrame.
- Wall collision and bouncing.
- Cross-window communication using BroadcastChannel.
- Automatic peer discovery using heartbeat messages.
- Window position and dimensions tracking.
- Horizontal portal handoff between neighboring windows.
- Ball position and velocity preservation.
- Handoff acknowledgement and duplicate-message protection.
- Connection status and window ID dashboard.
- Active portal edge visual effects.
- Reset and Spawn Ball controls.
- Peer timeout detection.
- Cleanup on window close.

## Technologies Used

- HTML5
- CSS3
- Vanilla JavaScript
- Canvas API
- BroadcastChannel API
- requestAnimationFrame
- Pointer Events API

## Project Structure

```text
PortalTab/
├── index.html
├── style.css
├── script.js
└── README.md
```

## How to Run

1. Open the project in Visual Studio Code.
2. Install the Live Server extension if needed.
3. Open `index.html` using Live Server.
4. Open the same Live Server URL in a second browser window.
5. Arrange both windows side by side.
6. Wait for the peer connection.
7. Spawn a ball and drag-and-flick it toward the connected window's edge.

Both windows must use the same origin and URL.

## Physics and Communication

The application uses requestAnimationFrame with delta time to update ball movement independently of frame rate.

BroadcastChannel is used to exchange:
- Window heartbeat information.
- Window position and dimensions.
- Ball handoff data.
- Handoff acknowledgements.
- Window departure notifications.

## Checkpoint Questions

### 1. What exact values are sent during a handoff? How is the ball's Y position adjusted if Window B is lower?

The handoff message contains:

- Source window ID.
- Target window ID.
- Unique handoff ID.
- Ball position (x and y).
- Ball velocity (vx and vy).
- Ball radius and color.
- Shared screen Y coordinate.
- Handoff direction.
- Timestamp.

The shared vertical screen coordinate is calculated using:

```javascript
const sharedScreenY = sourceBounds.y + ball.y;
```

The receiving window calculates its local Y coordinate using:

```javascript
const correctedY = message.sharedScreenY - ownBounds.y;
```

This preserves the ball's vertical position in the shared screen coordinate system.

### 2. At what exact frame does the portal handoff occur? How are duplicate handoffs prevented?

The handoff occurs during the animation frame in which the ball reaches the horizontal boundary and a connected neighboring window is detected.

The physics loop checks the ball's position against the arena boundaries and calls `handoffBall()` when a valid portal is available.

Duplicate handoffs are prevented using:
- A unique handoff ID generated with crypto.randomUUID().
- A pending handoff state.
- A received-handoff Set.
- A handoff acknowledgement from the receiving window.

The sending window removes its local ball before sending the handoff message, preventing both windows from retaining ownership of the same ball during a successful transfer.

## Developer

Built as a Vanilla JavaScript cross-window physics project.
