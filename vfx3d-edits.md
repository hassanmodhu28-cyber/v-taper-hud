VFX3D — INSTALL EDITS (3 tiny find-and-replace patches)
=======================================================
Apply these to your existing index.html, then paste the two blocks:
  (a) <style id="vfx3d">      → immediately before </head>
  (b) <script id="vfx3d-js">  → immediately before </body>, AFTER the vfx-js block
A fully patched index.html (your file + only these changes) is included
as download/index.html for reference/diffing.

--------------------------------------------------------------------
EDIT 1 of 3 — expose ARENA internals to the vfx3d layer (live getters)
Context: the ARENA module's public return statement, near the end of
the ARENA IIFE (search for "requestGyro:requestGyro").

FIND:
  return { boot:boot, shutdown:shutdown, anchorTo:anchorTo, hit:hit, rest:rest, resize:resize, probe:probe, state:state,
    loseContext:loseContext, restoreContext:restoreContext,
    setReduced:function(v){ reduced = !!v; if (reduced) stop(); else start(); renderStill(); }, requestGyro:requestGyro };

REPLACE WITH:
  return { boot:boot, shutdown:shutdown, anchorTo:anchorTo, hit:hit, rest:rest, resize:resize, probe:probe, state:state,
    loseContext:loseContext, restoreContext:restoreContext,
    setReduced:function(v){ reduced = !!v; if (reduced) stop(); else start(); renderStill(); }, requestGyro:requestGyro,
    /* vfx3d layer hooks: live read-only access for the 22-rank star (added by the vfx3d module) */
    three:function(){ return THREE; }, scene:function(){ return scene; }, camera:function(){ return camera; },
    sigil:function(){ return sigil; }, glOk:function(){ return mode === WEBGL && !!renderer && !lost; },
    still:function(){ renderStill(); } };

--------------------------------------------------------------------
EDIT 2 of 3 — drive VFX3D.tick from ARENA's frame loop
Context: inside ARENA's frame(t) function (search for "decay(dt); ease(dt);").

FIND:
    var dt = lastT ? Math.min(0.05, (t - lastT)/1000) : 0.016; lastT = t; T += dt; frames++;
    decay(dt); ease(dt);
    if (mode === WEBGL && renderer && !lost) renderGL(dt); else if (mode === FLAT) render2D(dt);

REPLACE WITH:
    var dt = lastT ? Math.min(0.05, (t - lastT)/1000) : 0.016; lastT = t; T += dt; frames++;
    decay(dt); ease(dt);
    if (window.VFX3D) VFX3D.tick(dt, T);   /* vfx3d layer: per-frame update, same cadence as the render */
    if (mode === WEBGL && renderer && !lost) renderGL(dt); else if (mode === FLAT) render2D(dt);

--------------------------------------------------------------------
EDIT 3 of 3 — static pose hook for calm/still renders
Context: inside ARENA's renderStill() function (search for "decay(0); ease(1);").

FIND:
  function renderStill(){
    st.stills++;
    decay(0); ease(1);
    if (mode === WEBGL && renderer && !lost) renderGL(0); else if (mode === FLAT) render2D(0);

REPLACE WITH:
  function renderStill(){
    st.stills++;
    decay(0); ease(1);
    if (window.VFX3D) VFX3D.stillTick();   /* vfx3d layer: static pose before a still frame (calm mode) */
    if (mode === WEBGL && renderer && !lost) renderGL(0); else if (mode === FLAT) render2D(0);

--------------------------------------------------------------------
NOTES
- No other lines change. Workout logic, storage, timers, data-act
  handlers, FXC, the FX blood canvas, the ember field and the CSS aura
  layer are untouched.
- VFX3D wraps ARENA.hit and ARENA.rest at runtime (property swap inside
  the vfx3d script) — the original functions always run first-class.
- Verified headless (Chromium 390x844, real Three.js CDN): WebGL mode,
  rank sweeps 1→22, rank-down, victory porthole anchor, set-click
  integration, calm reload (loops stopped), WebGL context loss → 2D →
  restore, and CDN-blocked 2D fallback. window.ERRS stayed empty in
  every scenario.
