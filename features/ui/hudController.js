export class HudController {
  constructor({ onPlay, onPause, onResume, onReplay, onMenu, onToggleMute } = {}) {
    this.callbacks = { onPlay, onPause, onResume, onReplay, onMenu, onToggleMute };
    this.elements = {
      app: document.getElementById('app'),
      hud: document.getElementById('hud'),
      speedLines: document.getElementById('speedLines'),
      toast: document.getElementById('toastBanner'),
      menu: document.getElementById('screenMenu'),
      pause: document.getElementById('screenPause'),
      results: document.getElementById('screenResults'),
      distance: document.getElementById('hudDistance'),
      coins: document.getElementById('hudCoins'),
      speed: document.getElementById('hudSpeed'),
      score: document.getElementById('hudScore'),
      mode: document.getElementById('modeBadge'),
      menuBestScore: document.getElementById('menuBestScore'),
      menuBestDist: document.getElementById('menuBestDist'),
      resScore: document.getElementById('resScore'),
      resDistance: document.getElementById('resDistance'),
      resCoins: document.getElementById('resCoins'),
      resBest: document.getElementById('resBest'),
      resNewBest: document.getElementById('resNewBest'),
      resReason: document.getElementById('resReason'),
    };
    this.toastTimer = 0;
    this.muted = false;
    this.bind('btnPlay', 'onPlay');
    this.bind('btnPause', 'onPause');
    this.bind('btnResume', 'onResume');
    this.bind('btnReplay', 'onReplay');
    this.bind('btnPauseMenu', 'onMenu');
    this.bind('btnResultsMenu', 'onMenu');
    for (const id of ['btnMuteHud', 'btnMuteMenu', 'btnPauseMute']) {
      const button = document.getElementById(id);
      if (button) button.addEventListener('click', () => this.callbacks.onToggleMute?.());
    }
    this.showScreen('menu');
    this.setMuted(false);
  }

  bind(id, callbackName) {
    const button = document.getElementById(id);
    if (button) button.addEventListener('click', () => this.callbacks[callbackName]?.());
  }

  showScreen(screen) {
    const active = screen === 'pause' ? 'pause' : screen === 'results' ? 'results' : screen === 'menu' ? 'menu' : null;
    for (const name of ['menu', 'pause', 'results']) {
      const element = this.elements[name];
      if (!element) continue;
      const visible = name === active;
      element.classList.toggle('hidden', !visible);
      element.setAttribute('aria-hidden', String(!visible));
    }
    this.elements.hud?.classList.toggle('hidden', screen !== 'playing' && screen !== 'pause');
    this.elements.speedLines?.classList.toggle('active', screen === 'playing' && this.speedNorm > 0.55);
  }

  updateHud({ distance = 0, coins = 0, speedKmh = 0, score = 0, mode = 'slide', speedNorm = 0 } = {}) {
    this.speedNorm = Number.isFinite(speedNorm) ? speedNorm : 0;
    this.setText(this.elements.distance, this.integer(distance));
    this.setText(this.elements.coins, this.integer(coins));
    this.setText(this.elements.speed, this.integer(speedKmh));
    this.setText(this.elements.score, this.integer(score));
    const gliding = mode === 'glider' || mode === 'gliding';
    if (this.elements.mode) {
      this.elements.mode.textContent = gliding ? 'GLIDER' : 'SLIDE';
      this.elements.mode.classList.toggle('glider', gliding);
    }
    this.elements.speedLines?.classList.toggle('active', speedNorm > 0.55);
  }

  updateMenuBest({ bestScore = 0, bestDistance = 0 } = {}) {
    this.setText(this.elements.menuBestScore, this.integer(bestScore));
    this.setText(this.elements.menuBestDist, this.integer(bestDistance));
  }

  showResults({ score = 0, distance = 0, coins = 0, bestScore = 0, isNewBest = false, reason = '' } = {}) {
    this.setText(this.elements.resScore, this.integer(score));
    this.setText(this.elements.resDistance, this.integer(distance));
    this.setText(this.elements.resCoins, this.integer(coins));
    this.setText(this.elements.resBest, this.integer(bestScore));
    this.setText(this.elements.resReason, reason || 'That was a cool run.');
    this.elements.resNewBest?.classList.toggle('hidden', !isNewBest);
    this.showScreen('results');
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    for (const id of ['btnMuteHud', 'btnMuteMenu', 'btnPauseMute']) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.classList.toggle('is-muted', this.muted);
      button.setAttribute('aria-label', this.muted ? 'Unmute sound' : 'Mute sound');
      button.setAttribute('title', this.muted ? 'Unmute sound' : 'Mute sound');
      if (id === 'btnPauseMute') button.innerHTML = `<span class="sound-icon" aria-hidden="true">♫</span> SOUND ${this.muted ? 'OFF' : 'ON'}`;
    }
  }

  showToast(text, accent = 'cyan') {
    const toast = this.elements.toast;
    if (!toast) return;
    window.clearTimeout(this.toastTimer);
    toast.textContent = String(text ?? '');
    toast.classList.remove('accent-gold', 'accent-coral');
    if (accent === 'gold' || accent === 'coral') toast.classList.add(`accent-${accent}`);
    toast.classList.toggle('visible', Boolean(text));
    this.toastTimer = window.setTimeout(() => toast.classList.remove('visible'), 2200);
  }

  integer(value) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(0, Math.round(number)).toLocaleString() : '0';
  }

  setText(element, value) {
    if (element) element.textContent = value;
  }
}
