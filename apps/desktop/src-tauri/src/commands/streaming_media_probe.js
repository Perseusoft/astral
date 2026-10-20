// Astral media probe. Injected by `commands/streaming_media.rs` into every
// frame of every streaming surface (`initialization_script_for_all_frames`),
// before any of the page's own scripts run.
//
// What it does, per frame:
//   * finds this frame's active <video>/<audio> (the one audibly playing, else
//     the one playing, else the largest one with a source);
//   * merges it with whatever its child frames report (players are often in a
//     cross-origin iframe), so each frame knows whether the active media is its
//     own or lives behind one of its <iframe>s;
//   * the TOP frame alone reports to Rust, through the single IPC command
//     `streaming_media_report`. Child frames have no Tauri IPC (Tauri injects
//     it into main frames only) and post to their parent instead;
//   * exposes fixed controls on a non-enumerable, non-writable global,
//     `window.__astralMedia`, which Rust drives with fixed strings. In a frame
//     whose active media lives in a child frame, a control is relayed down to
//     that child with postMessage.
//
// The page can read and call all of this. That is accepted: it can already
// control its own <video>, and the only thing it can send to Rust is a claim
// about its own now-playing, which Rust validates and clamps.
;(function () {
  'use strict'

  if (Object.prototype.hasOwnProperty.call(window, '__astralMedia')) return

  var TOP = window.top === window
  var DEBOUNCE_MS = 150
  var PERIODIC_MS = 1000
  var SEEK_STEP = 10

  // Captured before any page script can replace it. Main frame only.
  var internals = TOP ? window.__TAURI_INTERNALS__ : null
  var tauriInvoke =
    internals && typeof internals.invoke === 'function' ? internals.invoke.bind(internals) : null

  var known = new Set()
  var handlers = Object.create(null)
  var children = new Map() // child Window -> last state it reported
  var activeVia = null // null: active media is in this frame; else the child Window
  var lastKey = ''
  var timer = 0
  var pendingForce = false
  var periodic = 0

  // ── mediaSession: remember the page's own action handlers ─────────────────
  try {
    var proto = window.MediaSession && window.MediaSession.prototype
    if (proto && typeof proto.setActionHandler === 'function') {
      var original = proto.setActionHandler
      Object.defineProperty(proto, 'setActionHandler', {
        configurable: true,
        writable: true,
        value: function setActionHandler(action, handler) {
          try {
            handlers[String(action)] = typeof handler === 'function' ? handler : null
          } catch (_) {}
          return original.apply(this, arguments)
        }
      })
    }
  } catch (_) {}

  // ── finding the media ─────────────────────────────────────────────────────
  // `play` is patched so a media element inside a (closed) shadow root, which
  // querySelectorAll cannot see and whose events never reach `document`, is
  // still known the moment it starts.
  try {
    var mediaProto = window.HTMLMediaElement && window.HTMLMediaElement.prototype
    if (mediaProto && typeof mediaProto.play === 'function') {
      var originalPlay = mediaProto.play
      Object.defineProperty(mediaProto, 'play', {
        configurable: true,
        writable: true,
        value: function play() {
          try {
            if (!known.has(this)) {
              known.add(this)
              watch(this)
            }
            soon(false)
          } catch (_) {}
          return originalPlay.apply(this, arguments)
        }
      })
    }
  } catch (_) {}

  var EVENTS = [
    'play',
    'playing',
    'pause',
    'ended',
    'emptied',
    'loadedmetadata',
    'durationchange',
    'seeked',
    'volumechange',
    'ratechange'
  ]

  function onMediaEvent() {
    soon(false)
  }

  function watch(m) {
    for (var i = 0; i < EVENTS.length; i++) m.addEventListener(EVENTS[i], onMediaEvent, true)
  }

  // Media events do not bubble, but the capture phase still walks the light
  // DOM, so one listener on `document` sees every element that is not in a
  // shadow root.
  for (var e = 0; e < EVENTS.length; e++) document.addEventListener(EVENTS[e], onMediaEvent, true)

  function collect() {
    var list = Array.prototype.slice.call(document.querySelectorAll('video,audio'))
    known.forEach(function (m) {
      if (!m.isConnected) known.delete(m)
      else if (list.indexOf(m) < 0) list.push(m)
    })
    return list
  }

  function area(m) {
    var r = m.getBoundingClientRect()
    return Math.max(0, r.width) * Math.max(0, r.height)
  }

  function isPlaying(m) {
    return !m.paused && !m.ended && m.readyState > 2
  }

  function isMuted(m) {
    return m.muted || m.volume === 0
  }

  function hasSource(m) {
    return !!(m.currentSrc || m.srcObject || m.readyState > 0)
  }

  function score(m) {
    var s = Math.min(area(m), 1e11)
    if (hasSource(m)) s += 1e12
    if (isPlaying(m)) s += isMuted(m) ? 2e12 : 4e12
    return s
  }

  function pick() {
    var list = collect()
    var best = null
    var bestScore = -1
    for (var i = 0; i < list.length; i++) {
      var s = score(list[i])
      if (s > bestScore) {
        best = list[i]
        bestScore = s
      }
    }
    return best
  }

  function finiteOrNull(n) {
    return typeof n === 'number' && isFinite(n) ? n : null
  }

  function largestArtwork(md) {
    var art = md && md.artwork
    if (!art || !art.length) return ''
    var best = ''
    var bestPixels = -1
    for (var i = 0; i < art.length; i++) {
      var src = art[i] && art[i].src
      if (!src) continue
      var pixels = 0
      var sizes = String(art[i].sizes || '').split(/\s+/)
      for (var j = 0; j < sizes.length; j++) {
        var wh = sizes[j].toLowerCase().split('x')
        var p = (parseInt(wh[0], 10) || 0) * (parseInt(wh[1], 10) || 0)
        if (p > pixels) pixels = p
      }
      if (pixels > bestPixels) {
        best = String(src)
        bestPixels = pixels
      }
    }
    return best
  }

  function sessionMeta() {
    try {
      var md = navigator.mediaSession && navigator.mediaSession.metadata
      if (md && md.title) {
        return {
          title: String(md.title),
          artist: String(md.artist || md.album || ''),
          artwork: largestArtwork(md)
        }
      }
    } catch (_) {}
    return null
  }

  function localState() {
    var m = pick()
    if (!m || !hasSource(m)) return null
    var meta = sessionMeta()
    var duration = m.duration
    return {
      has: true,
      title: meta ? meta.title : String(document.title || ''),
      artist: meta ? meta.artist : '',
      artwork: meta ? meta.artwork : '',
      fromSession: !!meta,
      playing: isPlaying(m),
      muted: isMuted(m),
      position: finiteOrNull(m.currentTime),
      duration: finiteOrNull(duration),
      live: duration === Infinity,
      hasVideo: m.tagName === 'VIDEO' && (m.videoWidth > 0 || area(m) > 0),
      score: score(m)
    }
  }

  // ── merging with child frames ─────────────────────────────────────────────
  function childFrameElement(win) {
    var frames = document.querySelectorAll('iframe,frame')
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].contentWindow === win) return frames[i]
    }
    return null
  }

  function combined() {
    var best = localState()
    var via = null
    var bestScore = best ? best.score : -1
    children.forEach(function (state, win) {
      if (!childFrameElement(win)) {
        children.delete(win)
        return
      }
      if (state && state.has && state.score > bestScore) {
        best = state
        bestScore = state.score
        via = win
      }
    })
    activeVia = via
    if (best && via && !best.fromSession) {
      // A player in an iframe rarely knows what it is playing; the page that
      // embeds it usually does.
      var meta = sessionMeta()
      var copy = {}
      for (var k in best) copy[k] = best[k]
      if (meta) {
        copy.title = meta.title
        copy.artist = meta.artist
        copy.artwork = meta.artwork || copy.artwork
        copy.fromSession = true
      } else if (document.title) {
        copy.title = String(document.title)
      }
      best = copy
    }
    return best
  }

  // ── reporting ─────────────────────────────────────────────────────────────
  function forRust(s) {
    if (!s) return { has: false }
    return {
      has: true,
      title: s.title,
      artist: s.artist,
      artwork: s.artwork,
      playing: s.playing,
      muted: s.muted,
      position: s.position,
      duration: s.duration,
      live: s.live,
      hasVideo: s.hasVideo
    }
  }

  function send(s) {
    if (TOP) {
      var invoke = tauriInvoke
      if (!invoke) {
        var late = window.__TAURI_INTERNALS__
        if (late && typeof late.invoke === 'function') invoke = tauriInvoke = late.invoke.bind(late)
      }
      if (invoke) {
        try {
          var p = invoke('streaming_media_report', { report: forRust(s) })
          if (p && typeof p.catch === 'function') p.catch(function () {})
        } catch (_) {}
      }
    } else {
      try {
        window.parent.postMessage({ __astralMedia: 1, kind: 'report', state: s || { has: false } }, '*')
      } catch (_) {}
    }
  }

  function flush(force) {
    timer = 0
    var s = combined()
    var key = JSON.stringify(s ? [s.has, s.title, s.artist, s.artwork, s.playing, s.muted, s.duration, s.live, s.hasVideo] : 0)
    if (miniOn) applyMini()
    var localPlaying = !!(s && s.playing && activeVia === null)
    if (localPlaying && !periodic) {
      periodic = setInterval(function () {
        soon(true)
      }, PERIODIC_MS)
    } else if (!localPlaying && periodic) {
      clearInterval(periodic)
      periodic = 0
    }
    if (!force && key === lastKey) return
    lastKey = key
    send(s)
  }

  function soon(force) {
    if (force) pendingForce = true
    if (timer) return
    timer = setTimeout(function () {
      var f = pendingForce
      pendingForce = false
      flush(f)
    }, DEBOUNCE_MS)
  }

  window.addEventListener(
    'message',
    function (event) {
      var data = event.data
      if (!data || data.__astralMedia !== 1) return
      if (data.kind === 'report') {
        // Only from one of this frame's own frames.
        if (!event.source || !childFrameElement(event.source)) return
        var st = data.state
        children.set(event.source, st && typeof st === 'object' ? st : { has: false })
        soon(true)
      } else if (data.kind === 'cmd') {
        // Only from this frame's parent.
        if (TOP || event.source !== window.parent) return
        act(String(data.cmd), data.arg)
      }
    },
    false
  )

  window.addEventListener('pagehide', function () {
    if (!TOP) send(null)
  })

  // ── controls ──────────────────────────────────────────────────────────────
  function relay(cmd, arg) {
    if (!activeVia || !childFrameElement(activeVia)) return false
    try {
      activeVia.postMessage({ __astralMedia: 1, kind: 'cmd', cmd: cmd, arg: arg }, '*')
      return true
    } catch (_) {
      return false
    }
  }

  function callHandler(action, details) {
    var h = handlers[action]
    if (typeof h !== 'function') return false
    try {
      var d = { action: action }
      if (details) for (var k in details) d[k] = details[k]
      h(d)
      return true
    } catch (_) {
      return false
    }
  }

  function startPlaying(m) {
    try {
      var p = m.play()
      if (p && typeof p.catch === 'function') p.catch(function () {})
    } catch (_) {}
  }

  function seekTo(m, seconds) {
    if (typeof seconds !== 'number' || !isFinite(seconds)) return
    var target = Math.max(0, seconds)
    if (isFinite(m.duration)) target = Math.min(target, m.duration)
    try {
      m.currentTime = target
    } catch (_) {}
  }

  function act(cmd, arg) {
    combined()
    if (cmd === 'mini') {
      setMini(!!arg)
      relay(cmd, arg)
      return
    }
    // A page that registered its own next/previous handlers knows what "next"
    // means (next episode, next video); prefer it at whatever level it lives.
    if (cmd === 'next' && callHandler('nexttrack')) return
    if (cmd === 'prev' && callHandler('previoustrack')) return
    if (relay(cmd, arg)) return
    var m = pick()
    if (!m) return
    switch (cmd) {
      case 'toggle':
        if (m.paused || m.ended) startPlaying(m)
        else m.pause()
        break
      case 'play':
        startPlaying(m)
        break
      case 'pause':
        m.pause()
        break
      case 'next':
        // No page handler and no generic meaning: do nothing.
        break
      case 'prev':
        seekTo(m, m.currentTime - SEEK_STEP)
        break
      case 'seek':
        if (!callHandler('seekto', { seekTime: arg, fastSeek: false })) seekTo(m, arg)
        break
      case 'seekBy':
        if (typeof arg === 'number' && isFinite(arg)) seekTo(m, m.currentTime + arg)
        break
      default:
        break
    }
    soon(false)
  }

  // ── mini mode ─────────────────────────────────────────────────────────────
  // Makes the active media (or the <iframe> it lives behind) fill this frame's
  // viewport on black. `position: fixed` is relative to the viewport only if
  // no ancestor establishes a containing block for fixed descendants, and a
  // whole list of properties does (transform and its individual longhands,
  // perspective, filter, backdrop-filter, contain, container-type,
  // will-change, content-visibility). So every ancestor of the target has
  // those neutralised while mini is on, inline and `!important` — inline
  // because a stylesheet does not reach into shadow roots, and because an
  // inline important declaration outranks any author stylesheet.
  var miniOn = false
  var miniTarget = null
  var miniSaved = [] // [element, property, oldValue, oldPriority]
  var miniStyle = null
  var miniObserver = null
  var applying = false

  var CHAIN_PROPS = [
    ['transform', 'none'],
    ['translate', 'none'],
    ['rotate', 'none'],
    ['scale', 'none'],
    ['perspective', 'none'],
    ['filter', 'none'],
    ['backdrop-filter', 'none'],
    ['-webkit-backdrop-filter', 'none'],
    ['contain', 'none'],
    ['container-type', 'normal'],
    ['will-change', 'auto'],
    ['content-visibility', 'visible'],
    ['clip-path', 'none'],
    ['mask', 'none'],
    ['-webkit-mask', 'none'],
    ['opacity', '1'],
    ['transition', 'none'],
    ['visibility', 'visible']
  ]

  var TARGET_PROPS = [
    ['position', 'fixed'],
    ['inset', '0px'],
    ['top', '0px'],
    ['left', '0px'],
    ['right', 'auto'],
    ['bottom', 'auto'],
    ['width', '100vw'],
    ['height', '100vh'],
    ['max-width', 'none'],
    ['max-height', 'none'],
    ['min-width', '0px'],
    ['min-height', '0px'],
    ['margin', '0px'],
    ['padding', '0px'],
    ['border', '0px'],
    ['transform', 'none'],
    ['translate', 'none'],
    ['rotate', 'none'],
    ['scale', 'none'],
    ['object-fit', 'contain'],
    ['background', '#000'],
    ['z-index', '2147483647'],
    ['opacity', '1'],
    ['visibility', 'visible'],
    ['display', 'block'],
    ['transition', 'none']
  ]

  var HIDE_REST_CSS =
    'html[data-astral-mini],html[data-astral-mini] body{background:#000!important;overflow:hidden!important}' +
    'html[data-astral-mini] body *{visibility:hidden!important}' +
    'html[data-astral-mini] [data-astral-mini-target],html[data-astral-mini] [data-astral-mini-target] *{visibility:visible!important}'

  function setImportant(el, prop, value) {
    miniSaved.push([el, prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)])
    el.style.setProperty(prop, value, 'important')
  }

  function parentAcrossShadow(el) {
    if (el.parentElement) return el.parentElement
    var root = el.getRootNode && el.getRootNode()
    return root && root.host ? root.host : null
  }

  function clearMini() {
    if (miniObserver) {
      miniObserver.disconnect()
      miniObserver = null
    }
    for (var i = miniSaved.length - 1; i >= 0; i--) {
      var s = miniSaved[i]
      try {
        if (s[2]) s[0].style.setProperty(s[1], s[2], s[3])
        else s[0].style.removeProperty(s[1])
      } catch (_) {}
    }
    miniSaved = []
    if (miniTarget) {
      try {
        miniTarget.removeAttribute('data-astral-mini-target')
      } catch (_) {}
    }
    miniTarget = null
    document.documentElement.removeAttribute('data-astral-mini')
  }

  function currentTarget() {
    if (activeVia) return childFrameElement(activeVia)
    // An <audio> element has nothing to show; mini mode then only blacks out
    // the page, which is still the honest answer for a popover.
    var m = pick()
    return m && m.tagName === 'VIDEO' ? m : null
  }

  function applyMini() {
    if (applying) return
    var target = currentTarget()
    if (target === miniTarget && target && target.isConnected) return
    applying = true
    try {
      clearMini()
      if (!miniStyle) {
        miniStyle = document.createElement('style')
        miniStyle.setAttribute('data-astral-mini-style', '')
        miniStyle.textContent = HIDE_REST_CSS
      }
      if (!miniStyle.isConnected) (document.head || document.documentElement).appendChild(miniStyle)
      document.documentElement.setAttribute('data-astral-mini', '')
      if (!target) return
      miniTarget = target
      target.setAttribute('data-astral-mini-target', '')
      for (var a = parentAcrossShadow(target); a; a = parentAcrossShadow(a)) {
        for (var i = 0; i < CHAIN_PROPS.length; i++) setImportant(a, CHAIN_PROPS[i][0], CHAIN_PROPS[i][1])
      }
      for (var j = 0; j < TARGET_PROPS.length; j++) setImportant(target, TARGET_PROPS[j][0], TARGET_PROPS[j][1])
      // Players resize their own <video> through `element.style`, and a plain
      // assignment replaces an important inline declaration. Put it back.
      if (window.MutationObserver) {
        miniObserver = new MutationObserver(function () {
          if (applying || !miniTarget) return
          applying = true
          try {
            for (var k = 0; k < TARGET_PROPS.length; k++) {
              var p = TARGET_PROPS[k]
              if (miniTarget.style.getPropertyValue(p[0]) !== p[1] || miniTarget.style.getPropertyPriority(p[0]) !== 'important') {
                miniTarget.style.setProperty(p[0], p[1], 'important')
              }
            }
          } finally {
            applying = false
          }
        })
        miniObserver.observe(target, { attributes: true, attributeFilter: ['style'] })
      }
    } finally {
      applying = false
    }
  }

  function setMini(on) {
    miniOn = on
    if (on) {
      applyMini()
    } else {
      clearMini()
      if (miniStyle && miniStyle.isConnected) miniStyle.remove()
    }
  }

  // ── the fixed controls ────────────────────────────────────────────────────
  var api = Object.freeze({
    toggle: function () {
      act('toggle')
    },
    play: function () {
      act('play')
    },
    pause: function () {
      act('pause')
    },
    next: function () {
      act('next')
    },
    prev: function () {
      act('prev')
    },
    seek: function (seconds) {
      act('seek', Number(seconds))
    },
    seekBy: function (delta) {
      act('seekBy', Number(delta))
    },
    mini: function (on) {
      act('mini', !!on)
    },
    // Read-only diagnostics, for a developer with the inspector open: which
    // element the probe thinks is active and what it would report.
    debug: function () {
      var s = combined()
      return { state: s, via: activeVia ? 'child-frame' : 'self', mini: miniOn, frames: children.size }
    }
  })

  try {
    Object.defineProperty(window, '__astralMedia', {
      value: api,
      enumerable: false,
      configurable: false,
      writable: false
    })
  } catch (_) {}

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      soon(false)
    })
  } else {
    soon(false)
  }
})()
