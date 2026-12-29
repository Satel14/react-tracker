import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { getMapMeta, highResUrl, HIGH_RES_SIZES, wantedRasterTier } from "../../helpers/mapMeta";
import { buildTracks, sampleTracks, STATE } from "../../helpers/replayTracks";
import { createSweep, pruneFlashes, stretchFor } from "../../helpers/replayEvents";
import { drawBackground, drawScene, pickIndex, SCREEN } from "../../helpers/replayScene";
import {
  createShotWindow, createThrowWindow, flightSegment, flightAlpha, landingsAlpha,
  specialZonesAt, packagesAt,
} from "../../helpers/replayLayers";
import { clampCamera, fitCamera, followCamera, zoomAt, MIN_ZOOM } from "../../helpers/replayCamera";
import { claimPinch, createGestures, pointIn, wheelZoom } from "../../helpers/replayGestures";
import { watchDensity } from "../../helpers/replayDensity";
import { buildAtlas } from "./replaySprites";
import { zoneAt } from "./replayEngine";

// Two raster tiers behind the same idea: fetch the next one up once the map is
// being sampled past HIGH_RES_TRIGGER of the current one's native resolution.
// The source art is 8192px, so 4096 is a real step rather than an upscale --
// it is what makes the far end of the zoom range worth having. The trigger and
// the rule that reads it live in mapMeta, because the kill map draws the same
// rasters and a second copy would drift.
const RASTER_TIERS = HIGH_RES_SIZES;
const FLASH_CAP = 40;
// One doubling per double-click: enough to feel like a step, small enough
// that two of them do not overshoot the whole map.
const DOUBLE_CLICK_ZOOM = 2;
const DOUBLE_CLICK_MS = 250;

// Fetch the 2048 raster once the map is being sampled above ~70% of its native
// resolution. A fixed zoom constant cannot work: the break-even depends on the
// stage size AND on devicePixelRatio, so on a retina display it arrives at a
// much lower zoom than on a 1x one.
// Which tier this view wants: the smallest whose native resolution still
// covers the sampling, or the largest we have.
// Shared with the kill map, which draws the same rasters; see mapMeta.
const wantedTier = (v) => wantedRasterTier({ vw: v.vw, vh: v.vh, dpr: v.dpr, zoom: v.cam.zoom });

// Last-resort paint: only reached when no stylesheet resolved the token in
// TOKEN_FOR below. Deliberately approximate rather than a copy of the token
// value -- a copy is a second home for the same colour, and because this half
// only ever shows with the stylesheet gone, a retuned token would drift away
// from it in silence. Near enough to stay legible, far enough that nobody
// reads it as the source of truth. focal/enemy/dead must stay told apart even
// here, and band is the letterbox behind the map, so it must stay dark.
const FALLBACK_COLORS = {
  focal: "rgb(110,230,150)",
  enemy: "rgb(225,228,245)",
  dead: "rgb(108,112,144)",
  tracer: "rgb(255,140,140)",
  // The game's own colours: the blue zone hurts, the white circle is where to go.
  zoneCurrent: "rgb(80,170,250)",
  zoneNext: "rgb(250,250,250)",
  outside: "rgba(40,90,200,0.28)",
  ring: "rgb(250,220,60)",
  label: "rgb(255,255,255)",
  band: "rgb(16,25,40)",
  warn: "rgb(255,143,60)",
  zoneRed: "rgb(255,59,48)",
  zoneStorm: "rgb(200,162,90)",
  zoneEmp: "rgb(143,107,255)",
  crate: "rgb(255,62,200)",
  flight: "rgb(79,216,255)",
  shot: "rgb(255,205,80)",
  // The halo every marker is cut out with. Near-black so it reads against
  // snow and sand alike, and never mistakable for a team colour.
  outline: "rgb(20,18,30)",
};

// These three resolve to a token another entry already uses, so they share its
// fallback rather than repeating the literal -- which would duplicate a value
// and trip the colour ratchet for no gain.
FALLBACK_COLORS.danger = FALLBACK_COLORS.tracer;
FALLBACK_COLORS.healthOk = FALLBACK_COLORS.focal;
FALLBACK_COLORS.healthLow = FALLBACK_COLORS.zoneRed;

const TOKEN_FOR = {
  focal: "--ok",
  enemy: "--text",
  dead: "--rest",
  tracer: "--danger",
  ring: "--brand",
  label: "--text-strong",
  band: "--surface",
  warn: "--warn",
  zoneCurrent: "--zone-blue",
  zoneNext: "--text-strong",
  zoneRed: "--zone-red",
  zoneStorm: "--zone-storm",
  zoneEmp: "--zone-emp",
  crate: "--crate",
  flight: "--flight",
  shot: "--warn",
  danger: "--danger",
  healthOk: "--ok",
  healthLow: "--zone-red",
};

const resolveColors = (el) => {
  const out = { ...FALLBACK_COLORS };
  if (!el || typeof window === "undefined" || !window.getComputedStyle) return out;
  const cs = window.getComputedStyle(el);
  for (const [key, token] of Object.entries(TOKEN_FOR)) {
    const v = cs.getPropertyValue(token).trim();
    if (v) out[key] = v;
  }
  return out;
};

const onLink = (e) => !!e.target.closest?.("a");

const ReplayStage = forwardRef(({ data, clockRef, focusedAccountId, onSelect, mapLabel, publish, layers, follow, onFollowChange, fullscreenRef, fullscreenLabel = "Fullscreen", exitFullscreenLabel, children }, ref) => {
  const wrapRef = useRef(null);
  const bgRef = useRef(null);
  const fxRef = useRef(null);

  const meta = useMemo(() => getMapMeta(data.rawMapName), [data.rawMapName]);
  const tracks = useMemo(() => buildTracks(data.players), [data.players]);
  const sweep = useMemo(() => createSweep(data.kills || []), [data.kills]);
  const shotWindow = useMemo(() => createShotWindow(data.shots), [data.shots]);
  const throwWindow = useMemo(
    () => createThrowWindow(data.throws, data.throwKinds),
    [data.throws, data.throwKinds],
  );
  // The flight corridor and the focal id set are per-match constants: computing
  // them once keeps the frame loop free of allocation.
  const flightSeg = useMemo(
    () => flightSegment(data.flight, data.mapMax),
    [data.flight, data.mapMax],
  );
  const focalIds = useMemo(
    () => new Set((data.players || []).filter((p) => p.isFocal).map((p) => p.accountId)),
    [data.players],
  );

  const view = useRef({
    cam: fitCamera(data.mapMax),
    vw: 0,
    vh: 0,
    dpr: 1,
    bgDirty: true,
    image: null,
    tier: 0,
    loadedTier: 0,
    atlas: null,
    colors: { ...FALLBACK_COLORS },
    flashes: [],
    hoveredIndex: -1,
    gestures: createGestures(),
    deselect: null,
    mapGen: 0,
    // Asks for one more frame. The loop sleeps while nothing on the map changes.
    wake: () => {},
    follow: false,
    shownDeath: null,
    crateArt: null,
    // Reused every frame by the layer selectors; never reallocated.
    shotBuf: [],
    zoneBuf: [],
    pkgBuf: [],
    throwBuf: [],
    layers: {},
  });

  const focusedRef = useRef(focusedAccountId);
  useEffect(() => {
    const v = view.current;
    focusedRef.current = focusedAccountId;
    v.wake();
    return () => clearTimeout(v.deselect);
  }, [focusedAccountId]);

  // Armed by the caller, disarmed by a drag. Zooming keeps it: at the smallest zoom
  // the whole map is in view and there is nothing to follow.
  useEffect(() => {
    const v = view.current;
    v.follow = !!follow && !!focusedAccountId;
    v.shownDeath = null;
    v.wake();
  }, [follow, focusedAccountId]);

  // Layer flags are read by the draw loop every frame, so they live in the view
  // ref rather than in state: toggling one must not re-render the tree while
  // the animation is running.
  useEffect(() => {
    const v = view.current;
    v.layers = layers || {};
    v.wake();
  }, [layers]);

  // PUBG's own care-package artwork. Three small PNGs, loaded once and shared by
  // every crate on the map; until they arrive the drawn glyph stands in.
  useEffect(() => {
    if (typeof Image === "undefined") return undefined;
    let cancelled = false;
    const v = view.current;
    for (const [key, file] of [["falling", "CarePackage_Flying"], ["landed", "CarePackage_Normal"], ["open", "CarePackage_Open"]]) {
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        v.crateArt = { ...(v.crateArt || {}), [key]: img };
        v.wake();
      };
      img.src = `/map-icons/${file}.png`;
    }
    return () => { cancelled = true; };
  }, []);

  // Climb one tier at a time, and never back down: a coarser raster arriving
  // late must not replace a sharper one already on screen.
  const requestTier = useCallback(() => {
    const v = view.current;
    if (typeof Image === "undefined") return;
    const want = wantedTier(v);
    if (want <= v.tier) return;
    const size = RASTER_TIERS[Math.min(want, RASTER_TIERS.length) - 1];
    const url = highResUrl(data.rawMapName, size);
    if (!url) return;
    const previousTier = v.tier;
    const climbing = want;
    v.tier = climbing;
    const gen = v.mapGen;
    const img = new Image();
    img.onload = () => {
      if (v.mapGen !== gen || climbing < v.loadedTier) return;
      v.loadedTier = climbing;
      v.image = img;
      v.bgDirty = true;
      v.wake();
    };
    img.onerror = () => {
      // The tier is not there; drop back so a later zoom can retry the one
      // below rather than the map being stuck on the base raster forever.
      if (v.mapGen === gen && v.tier === climbing) v.tier = previousTier;
    };
    img.src = url;
  }, [data.rawMapName]);

  // Every change of view by hand goes through here.
  const moveCamera = useCallback((next) => {
    const v = view.current;
    if (next === v.cam) return;
    v.cam = next;
    v.bgDirty = true;
    // Zoomed in, a finger drags the map; at the smallest zoom it scrolls the page.
    wrapRef.current?.toggleAttribute("data-zoomed", next.zoom > MIN_ZOOM);
    requestTier();
    v.wake();
  }, [requestTier]);

  useEffect(() => {
    const v = view.current;
    v.mapGen += 1;
    v.flashes.length = 0;
    v.tier = 0;
    v.loadedTier = 0;
    v.image = null;
    moveCamera(fitCamera(data.mapMax));
    // Also invalidates an in-flight high-res load on unmount, so a late
    // onload with no map change finds a stale generation and drops itself.
    return () => { v.mapGen += 1; };
  }, [data.mapMax, data.rawMapName, moveCamera]);

  // Base raster first, so there is never a blank frame.
  useEffect(() => {
    if (!meta.image || typeof Image === "undefined") return undefined;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      const v = view.current;
      if (cancelled || v.loadedTier > 0) return;
      v.image = img;
      v.bgDirty = true;
      v.wake();
    };
    img.src = meta.image;
    return () => { cancelled = true; };
  }, [meta.image]);

  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    const bg = bgRef.current;
    const fx = fxRef.current;
    if (!wrap || !bg || !fx) return;
    const rect = wrap.getBoundingClientRect();
    const vw = Math.max(1, Math.round(rect.width));
    const vh = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 2);
    const v = view.current;
    if (v.vw === vw && v.vh === vh && v.dpr === dpr) return;
    v.vw = vw; v.vh = vh; v.dpr = dpr;
    for (const canvas of [bg, fx]) {
      const w = Math.round(vw * dpr);
      const h = Math.round(vh * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      canvas.style.width = `${vw}px`;
      canvas.style.height = `${vh}px`;
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    v.colors = resolveColors(fx);
    v.atlas = buildAtlas({ dpr, colors: v.colors });
    v.cam = clampCamera(v.cam, vw, vh);
    v.bgDirty = true;
    // A retina display can already be past the trigger at zoom 1.
    requestTier();
    v.wake();
  }, [requestTier]);

  useEffect(() => {
    measure();
    if (typeof ResizeObserver === "undefined" || !wrapRef.current) return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [measure]);
  useEffect(() => watchDensity(measure), [measure]);

  // --accent et al. live on .app.<theme>, so a theme swap (which only ever
  // toggles that class) needs its own watcher to avoid stale canvas colours.
  useEffect(() => {
    const fx = fxRef.current;
    if (!fx || typeof MutationObserver === "undefined") return undefined;
    const app = fx.closest(".app");
    if (!app) return undefined;
    const v = view.current;
    const onThemeChange = () => {
      v.colors = resolveColors(fx);
      v.atlas = buildAtlas({ dpr: v.dpr, colors: v.colors });
      v.bgDirty = true;
      v.wake();
    };
    const mo = new MutationObserver(onThemeChange);
    mo.observe(app, { attributes: true, attributeFilter: ["class"] });
    return () => mo.disconnect();
  }, []);

  // Reset the sweep cursor whenever the clock jumps -- and once on mount, since
  // the clock outlives this component (tab switch, "Reset view") and a fresh
  // sweep would otherwise replay every kill since t=0 as one burst of tracers.
  useEffect(() => {
    const core = clockRef.current;
    if (!core) return undefined;
    const onSeek = (t) => {
      sweep.reset(t);
      view.current.flashes.length = 0;
      view.current.bgDirty = true;
    };
    onSeek(core.t);
    core.onSeek(onSeek);
    return () => core.offSeek(onSeek);
  }, [clockRef, sweep]);

  // Wheel needs { passive: false } to preventDefault, so it is registered by hand.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      const v = view.current;
      const zoom = wheelZoom(e, v.cam.zoom);
      if (zoom === null) return;
      e.preventDefault();
      if (!v.vw) return;
      const p = pointIn(el, e);
      moveCamera(zoomAt(v.cam, v.vw, v.vh, zoom, p.x, p.y));
    };
    const releasePinch = claimPinch(el);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      releasePinch();
    };
  }, [moveCamera]);

  // Runs while the clock does, or while a kill line is fading. Otherwise a frame is
  // drawn only when something calls wake().
  useEffect(() => {
    let raf = null;
    const frame = (nowMs) => {
      raf = null;
      const v = view.current;
      const core = clockRef.current;
      const fx = fxRef.current;
      const bg = bgRef.current;
      if (core && v.vw) {
        const wasPlaying = core.playing;
        const { t, playing } = core.advance(nowMs);
        // The last frame is always told: no other one comes after it.
        if (publish && (core.shouldPublish(nowMs) || (wasPlaying && !playing))) publish();
        for (const kill of sweep.sweepTo(t)) {
          v.flashes.push({ bornMs: nowMs, kx: kill.kx, ky: kill.ky, vx: kill.vx, vy: kill.vy });
        }
        pruneFlashes(v.flashes, nowMs, SCREEN.flashLifetimeMs, FLASH_CAP);
        sampleTracks(tracks, t);

        if (v.follow && focusedRef.current) {
          const i = tracks.meta.findIndex((m) => m.accountId === focusedRef.current);
          if (i >= 0 && tracks.outState[i] !== STATE.ABSENT) {
            // A death is shown once, and then the camera is the viewer's again.
            const death = tracks.outState[i] === STATE.DEAD ? tracks.outDied[i] : null;
            if (death === null || death !== v.shownDeath) {
              const next = followCamera(v.cam, tracks.outX[i], tracks.outY[i], v.vw, v.vh);
              // followCamera returns the same object when nothing moved, so this
              // only marks the background dirty on a real change.
              if (next !== v.cam) { v.cam = next; v.bgDirty = true; }
            }
            v.shownDeath = death;
          }
        }

        const bgCtx = bg && bg.getContext("2d");
        if (bgCtx && v.bgDirty) {
          drawBackground(bgCtx, { cam: v.cam, vw: v.vw, vh: v.vh, image: v.image, bandColor: v.colors.band });
          v.bgDirty = false;
        }
        const fxCtx = fx && fx.getContext("2d");
        const stretch = stretchFor(core.speed);
        if (fxCtx) {
          drawScene(fxCtx, {
            cam: v.cam, vw: v.vw, vh: v.vh, tracks,
            zone: zoneAt(data.zones, t),
            flashes: v.flashes, nowMs,
            focusedAccountId: focusedRef.current,
            hoveredIndex: v.hoveredIndex,
            colors: v.colors, atlas: v.atlas,
            focalTeamId: data.focalTeamId ?? null,
            crateArt: v.crateArt,
            shots: shotWindow.activeAt(t, v.shotBuf, stretch),
            throws: throwWindow.activeAt(t, v.throwBuf, stretch),
            // Whole layer, not a window: damageAt walks it from the newest end
            // and stops at the first number too old, so a per-frame slice would
            // buy nothing and cost a cursor that scrubbing has to reset.
            damage: data.damage,
            specialZones: specialZonesAt(data.specialZones, t, v.zoneBuf),
            packages: packagesAt(data.packages, t, v.pkgBuf),
            landings: data.landings,
            landingsT: t,
            knocks: data.knocks,
            revives: data.revives,
            t,
            flightSeg,
            flight: data.flight,
            flightAlpha: flightAlpha(t),
            landingsAlpha: landingsAlpha(t),
            focalIds,
            layers: v.layers,
            stretch,
          });
        }
        if (playing || v.flashes.length > 0) wake();
      }
    };
    const wake = () => { if (raf === null) raf = requestAnimationFrame(frame); };
    const v = view.current;
    const core = clockRef.current;
    v.wake = wake;
    core?.onWake(wake);
    wake();
    return () => {
      v.wake = () => {};
      core?.offWake(wake);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [clockRef, data.zones, data.specialZones, data.packages, data.landings,
      data.knocks, data.revives, data.flight, data.focalTeamId, data.damage,
      sweep, tracks, publish, shotWindow, throwWindow, flightSeg, focalIds]);

  const hover = (index) => {
    const v = view.current;
    if (index === v.hoveredIndex) return;
    v.hoveredIndex = index;
    v.wake();
  };

  const onPointerDown = (e) => {
    // A captured press never reaches the link under it, and only the main button drags.
    if (e.button > 0 || onLink(e)) return;
    const v = view.current;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    v.gestures.down(e.pointerId, pointIn(wrapRef.current, e), v);
  };

  const onPointerMove = (e) => {
    const v = view.current;
    const p = pointIn(wrapRef.current, e);
    if (!v.gestures.has(e.pointerId)) {
      hover(pickIndex(tracks, v.cam, v.vw, v.vh, p.x, p.y));
      return;
    }
    const next = v.gestures.move(e.pointerId, p, v);
    if (next === v.cam) return;
    // Dragging means the viewer wants to look elsewhere; a camera that snapped
    // back to the followed player would be unusable.
    if (v.follow && !v.gestures.pinching) {
      v.follow = false;
      onFollowChange?.(false);
    }
    moveCamera(next);
  };

  const onPointerUp = (e) => {
    const v = view.current;
    if (!v.gestures.up(e.pointerId, v) || !v.vw) return;
    const p = pointIn(wrapRef.current, e);
    const hit = pickIndex(tracks, v.cam, v.vw, v.vh, p.x, p.y);
    const id = hit >= 0 ? tracks.meta[hit].accountId : null;
    clearTimeout(v.deselect);
    if (id && id !== focusedRef.current) onSelect(id);
    // Clearing waits: this may be the first half of a double click.
    else if (focusedRef.current) v.deselect = setTimeout(() => onSelect(null), DOUBLE_CLICK_MS);
  };

  const onPointerLost = (e) => view.current.gestures.cancel(e.pointerId, view.current);

  const [fullscreen, setFullscreen] = useState(false);
  const canFullscreen =
    typeof document !== "undefined" && typeof Element !== "undefined" &&
    typeof Element.prototype.requestFullscreen === "function";

  // The page hands in the element that holds the stage and its controls together.
  const fullscreenTarget = useCallback(() => fullscreenRef?.current || wrapRef.current, [fullscreenRef]);

  const toggleFullscreen = useCallback(() => {
    const el = fullscreenTarget();
    if (!el || !canFullscreen) return;
    // Both reject when the browser refuses (no transient activation, framed
    // without allow="fullscreen"); swallow rather than leak a rejection.
    const done = document.fullscreenElement === el ? document.exitFullscreen?.() : el.requestFullscreen?.();
    if (done && typeof done.catch === "function") done.catch(() => {});
  }, [canFullscreen, fullscreenTarget]);

  // The button's label has to follow the real state, not our last click:
  // Escape leaves fullscreen without going through us.
  useEffect(() => {
    if (!canFullscreen) return undefined;
    const onChange = () => setFullscreen(!!document.fullscreenElement && document.fullscreenElement === fullscreenTarget());
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [canFullscreen, fullscreenTarget]);

  const resetView = useCallback(() => {
    const v = view.current;
    moveCamera(clampCamera(fitCamera(v.cam.mapMax), v.vw, v.vh));
  }, [moveCamera]);

  // The page's Reset view button drives the same code path as the R shortcut,
  // rather than remounting the stage and discarding its loaded rasters.
  useImperativeHandle(ref, () => ({ resetView, toggleFullscreen }), [resetView, toggleFullscreen]);

  // Double-click zooms IN, toward the cursor, the way every other map does.
  // It used to reset the view, which meant selecting two players in quick
  // succession threw away the zoom the viewer had just set up -- and read as
  // the camera resetting on its own, because nothing they did looked like a
  // reset. Reset lives on its button and on R.
  const onDoubleClick = (e) => {
    const v = view.current;
    if (!v.vw || v.gestures.dragged || onLink(e)) return;
    clearTimeout(v.deselect);
    const p = pointIn(wrapRef.current, e);
    moveCamera(zoomAt(v.cam, v.vw, v.vh, v.cam.zoom * DOUBLE_CLICK_ZOOM, p.x, p.y));
  };

  // The button does two jobs, so it needs two names -- a screen reader told
  // "Fullscreen" while already in fullscreen is being told the opposite of
  // what the button does.
  const label = fullscreen ? (exitFullscreenLabel || fullscreenLabel) : fullscreenLabel;

  return (
    <div
      ref={wrapRef}
      className="replay-stage"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerLost}
      onLostPointerCapture={onPointerLost}
      onPointerLeave={() => hover(-1)}
      onDoubleClick={onDoubleClick}
    >
      <canvas ref={bgRef} className="replay-stage__layer replay-stage__layer--bg" aria-hidden="true" />
      <canvas ref={fxRef} className="replay-stage__layer replay-stage__layer--fx" role="img" aria-label={mapLabel} />
      {children}
      {canFullscreen ? (
        <button
          type="button"
          className="replay-stage__fullscreen"
          onClick={toggleFullscreen}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          aria-label={label}
          title={label}
        >
          {fullscreen ? "✕" : "⛶"}
        </button>
      ) : null}
    </div>
  );
});

ReplayStage.displayName = "ReplayStage";

export default ReplayStage;
