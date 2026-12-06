# Skybound — browser demo

A playable HTML5 port of the Week 4 capstone build, so the game can be shown without installing
Unity. Same three level maps, same rules: three lives, coins, patrol and chase enemies, shield /
magnet / feather power-ups, checkpoints, flag finish, local best score.

**Play:** https://shuraimk27.github.io/skybound-demo/

The Unity project and the full release pack live in
[skybound-capstone](https://github.com/shuraimk27/skybound-capstone).

## Controls

- Keyboard: A/D or arrows to move, Space/W/Up to jump, Esc to pause, R to restart, M to mute.
- Touch: drag the left side to move (a thumb-stick appears where you touch), tap the right side to
  jump, use the pause button top-right.
- The game is landscape; on a phone rotate it first.

## What this demo is, and is not

It is the same design and the same maps, re-implemented in canvas JavaScript so it runs in any
modern browser with no install. It is not the Unity build: the submitted capstone is the Unity
project, and this page exists so the game can be played in a demo on any device.

Files: `index.html`, `css/game.css`, `js/levels.js` (the maps), `js/game.js` (the game).
