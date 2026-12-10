# Blockbound

Blockbound is a small, original first-person voxel sandbox that runs directly in a modern browser. It has no build step, external libraries, game assets, or runtime network dependencies.

## Play

Open the published GitHub Pages site, or serve this directory locally:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Controls

- Click **Enter World** to begin and capture the mouse.
- **W A S D** moves; mouse looks; **Space** jumps or flies up; **Shift** flies down.
- **Left click** mines and **right click** places blocks.
- **1–6** selects a hotbar block; **M** opens the game-mode menu; **Esc** releases the mouse.
- On touch screens, drag the world to look and use the on-screen movement controls.

## Modes

- **Survival:** finite inventory, hunger, health, mining, building, and jumping.
- **Creative:** unlimited blocks and flight; world collision remains enabled.
- **Adventure:** explore without changing blocks.
- **Spectator:** free flight through the world without block interaction.

World edits and inventory are saved in the browser's local storage.
