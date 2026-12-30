import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

// Use actual row and header dimensions so browser zoom and Rancher themes are respected.
export function useKiosk(visible, open) {
  const board = ref(null), space = ref(null);
  const kiosk = ref(false), paused = ref(false), page = ref(0), size = ref(1);
  const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / size.value)));
  const displayed = computed(() => kiosk.value
    ? visible.value.slice(page.value * size.value, (page.value + 1) * size.value)
    : visible.value);
  let observer, rotation;

  function measure() {
    if (!kiosk.value || !space.value) return;
    if (window.innerWidth < 960) { leave(); return; }
    const row = space.value.querySelector('.md-row');
    if (!row) return;
    const available = space.value.clientHeight - space.value.querySelector('thead').getBoundingClientRect().height - 5;
    size.value = Math.max(1, Math.floor(available / row.getBoundingClientRect().height));
  }

  function move(delta) {
    open.value = '';
    page.value = (page.value + delta + pageCount.value) % pageCount.value;
    plan();
  }

  function plan() {
    clearTimeout(rotation);
    if (kiosk.value && !paused.value && !open.value && !document.hidden && pageCount.value > 1) {
      rotation = setTimeout(() => move(1), 15000);
    }
  }

  async function enter() {
    open.value = '';
    page.value = 0;
    paused.value = false;
    kiosk.value = true;
    try {
      await board.value.requestFullscreen?.();
    } catch { /* A fixed full-window view works when native fullscreen is blocked. */ }
    await nextTick();
    measure();
    board.value?.querySelector('.md-kiosk-toggle')?.focus({ preventScroll:true });
  }

  function leave() {
    if (!kiosk.value) return;
    kiosk.value = false;
    page.value = 0;
    open.value = '';
    if (document.fullscreenElement === board.value) document.exitFullscreen().catch(() => {});
  }

  function fullscreenChanged() {
    if (kiosk.value && document.fullscreenElement !== board.value) leave();
  }
  function escape(event) {
    if (event.key === 'Escape') leave();
  }
  watch([kiosk, space], () => {
    observer?.disconnect();
    if (kiosk.value && space.value) {
      observer?.observe(space.value);
      measure();
    }
  }, { flush:'post' });
  watch(visible, () => {
    if (!kiosk.value) return;
    if (open.value) {
      const index = visible.value.findIndex(r => r.id === open.value);
      if (index < 0) open.value = '';
      else page.value = Math.floor(index / size.value);
    }
    measure();
  }, { flush:'post' });
  watch([pageCount, size], () => {
    page.value = Math.min(page.value, pageCount.value - 1);
    if (open.value && !displayed.value.some(r => r.id === open.value)) open.value = '';
  });
  watch([kiosk, paused, open, pageCount], plan);
  onMounted(() => {
    observer = new ResizeObserver(measure);
    document.addEventListener('fullscreenchange', fullscreenChanged);
    document.addEventListener('keydown', escape);
    document.addEventListener('visibilitychange', plan);
  });
  onBeforeUnmount(() => {
    clearTimeout(rotation);
    observer?.disconnect();
    document.removeEventListener('fullscreenchange', fullscreenChanged);
    document.removeEventListener('keydown', escape);
    document.removeEventListener('visibilitychange', plan);
  });
  return { board, space, kiosk, paused, page, pageCount, displayed, enter, leave, move };
}
