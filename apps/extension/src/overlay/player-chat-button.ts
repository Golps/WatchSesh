/**
 * The chat button inside a streaming player: one plain outline chat bubble,
 * the same on every service, placed in the player's own control row so it is
 * part of the player rather than something floating over it. Being a real
 * child of the native controls means it fades exactly when they fade, and
 * pointing at it is pointing at the player's controls, so the player stays
 * awake while it is hovered. It takes the size, icon size, colour and button
 * classes (hover, press, focus) of a native button beside it.
 *
 * A service describes only where the button goes (see PlayerControlSlot);
 * everything else here is shared.
 */

/** Where a service's control row takes the chat button. */
export type PlayerControlSlot = {
  /** A native button whose size, icon size, colour and styling the chat button copies. */
  reference: HTMLElement;
  /** The chat button goes into the row directly before this element. */
  before: Element;
  /**
   * The classes the service gives a control button. Defaults to the reference's
   * own; a service sets this when the reference carries button-specific styles.
   */
  classes?: string;
};

export type ChatButtonView =
  | { kind: 'start' }
  | { kind: 'launcher'; unread: number; incomingCall: boolean };

/** Marks our own elements, so services can skip them when they look for a slot. */
export const CHAT_BUTTON_CLASS = 'watchsesh-player-chat';
const ITEM_CLASS = 'watchsesh-player-chat-item';

/** The bubble, drawn on a 24-unit grid: it spans 18 units, 20 with its stroke. */
export const CHAT_GLYPH = 'M21 11.5a8.5 8.5 0 0 1-12.3 7.6L3 21l1.9-5.7A8.5 8.5 0 1 1 21 11.5Z';
const GLYPH_SPAN = 20;
const SVG_NS = 'http://www.w3.org/2000/svg';

export function isChatButton(element: Element): boolean {
  return element.classList.contains(CHAT_BUTTON_CLASS) || element.classList.contains(ITEM_CLASS);
}

/**
 * The element our button is a sibling of: the reference itself, or the wrapper
 * the row puts around each control (Netflix wraps every button in a div).
 */
function itemFor(reference: Element, row: Element): Element {
  let item = reference;
  while (item.parentElement && item.parentElement !== row) item = item.parentElement;
  return item;
}

/** Painted bounds of a native icon, ignoring the padding of its canvas. */
function glyphHeight(reference: Element): number {
  let top = Infinity;
  let bottom = -Infinity;
  for (const shape of reference.querySelectorAll('svg path, svg circle, svg rect, svg polygon')) {
    const rect = shape.getBoundingClientRect();
    if (!rect.height) continue;
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  return bottom > top ? bottom - top : 0;
}

/** A copy of a native wrapper's styling only: no ids, labels or service data. */
function shell(native: Element, withStyle = false): HTMLElement {
  const copy = document.createElement(native.tagName.toLowerCase() === 'button' ? 'span' : 'div');
  const classes = native.getAttribute('class');
  if (classes) copy.setAttribute('class', classes);
  const style = withStyle ? native.getAttribute('style') : null;
  if (style) copy.setAttribute('style', style);
  return copy;
}

/** An empty element a row puts between its controls to space them (Netflix does). */
function isSpacer(element: Element | null): element is Element {
  return (
    element !== null &&
    !isChatButton(element) &&
    element.childElementCount === 0 &&
    !element.textContent?.trim() &&
    element.getBoundingClientRect().width > 0
  );
}

/** A provider can fade each button separately, even while its row stays interactive. */
function followVisibility(reference: HTMLElement, row: Element, button: HTMLButtonElement) {
  // Match each button and wrapper separately. Their common row already fades both controls.
  const layers: {
    native: Element;
    copy: HTMLElement;
    opacity: Animation | null;
    restingAlpha?: number;
  }[] = [];
  let nativeNode: Element | null = reference;
  let copy: HTMLElement | null = button;
  while (nativeNode && nativeNode !== row && copy) {
    layers.push({ native: nativeNode, copy, opacity: null });
    nativeNode = nativeNode.parentElement;
    copy = copy.parentElement;
  }
  let frame: number | null = null;
  const running = new Set<Animation>();
  const refresh = () => {
    const readings = layers.map((layer) => {
      const style = getComputedStyle(layer.native);
      const alpha = Number(style.opacity);
      const copyAlpha = Number(getComputedStyle(layer.copy).opacity);
      const interacting = layer.copy.matches(':hover, :focus-within');
      if (!layer.opacity && !interacting && !running.size && alpha === copyAlpha && alpha > 0)
        layer.restingAlpha = alpha;
      return {
        alpha,
        concealed: style.visibility !== 'visible' || style.display === 'none',
        pointerEvents: style.pointerEvents,
        // Ordinary provider CSS already handles most controls, including their hover feedback.
        matches:
          alpha === 1 ||
          (!layer.opacity && copyAlpha === alpha) ||
          (interacting && !running.size && alpha === layer.restingAlpha),
      };
    });
    for (const [index, layer] of layers.entries()) {
      const { alpha, matches } = readings[index]!;
      if (matches) {
        layer.opacity?.cancel();
        layer.opacity = null;
      } else {
        // Setting CSS opacity every frame restarts any transition copied from the native button.
        // A stationary effect gives the copy the native frame directly, preserving other transitions.
        layer.opacity ??= new Animation(
          new KeyframeEffect(layer.copy, [{ opacity: 0 }, { opacity: 1 }], {
            duration: 1000,
            fill: 'both',
          }),
          document.timeline,
        );
        const position = alpha * 1000;
        if (layer.opacity.currentTime !== position) layer.opacity.currentTime = position;
      }
    }
    const concealed = readings.some((reading) => reading.concealed);
    if (concealed) button.style.setProperty('visibility', 'hidden', 'important');
    else button.style.removeProperty('visibility');
    if (
      concealed ||
      readings.some(({ alpha }) => alpha === 0) ||
      readings[0]?.pointerEvents === 'none'
    )
      button.style.setProperty('pointer-events', 'none', 'important');
    else button.style.removeProperty('pointer-events');
  };
  const sample = () => {
    frame = null;
    for (const animation of running)
      if (!animation.pending && animation.playState !== 'running') running.delete(animation);
    refresh();
    if (running.size) frame = requestAnimationFrame(sample);
  };
  const onAnimation = (event: Event) => {
    const native = event.target;
    if (!(native instanceof Element) || !layers.some((layer) => layer.native === native)) return;
    for (const animation of native.getAnimations()) {
      if (running.has(animation) || !(animation.effect instanceof KeyframeEffect)) continue;
      if (animation.effect.getKeyframes().some((key) => 'opacity' in key || 'visibility' in key))
        running.add(animation);
    }
    if (running.size && frame === null) frame = requestAnimationFrame(sample);
  };
  row.addEventListener('transitionrun', onAnimation, true);
  row.addEventListener('animationstart', onAnimation, true);
  const observer = new MutationObserver(refresh);
  for (const { native } of layers)
    observer.observe(native, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
  return {
    refresh,
    dispose() {
      observer.disconnect();
      for (const layer of layers) layer.opacity?.cancel();
      if (frame !== null) cancelAnimationFrame(frame);
      row.removeEventListener('transitionrun', onAnimation, true);
      row.removeEventListener('animationstart', onAnimation, true);
    },
  };
}

export function createPlayerChatButton(slot: () => PlayerControlSlot | null) {
  let item: HTMLElement | null = null;
  let button: HTMLButtonElement | null = null;
  let icon: SVGSVGElement | null = null;
  let badge: HTMLSpanElement | null = null;
  let spacer: HTMLElement | null = null;
  let builtFor: Element | null = null;
  let builtRow: Element | null = null;
  let visibility: ReturnType<typeof followVisibility> | null = null;
  let open: (() => void) | null = null;
  const references = new WeakMap<Element, number>();
  let sequence = 0;

  const remove = (): void => {
    visibility?.dispose();
    visibility = null;
    builtRow = null;
    item?.remove();
    spacer?.remove();
    item = null;
    spacer = null;
    button = null;
    icon = null;
    badge = null;
    builtFor = null;
  };

  /** Builds our control in the same nesting as the reference: wrapper, button, icon holder. */
  const build = (reference: HTMLElement, row: Element, classes: string): void => {
    remove();
    builtFor = reference;
    builtRow = row;
    button = document.createElement('button');
    button.type = 'button';
    button.className = `${classes} ${CHAT_BUTTON_CLASS}`.trim();
    // A click or key on our button must not also reach the player as a
    // play/pause or shortcut; movement still bubbles so the player stays awake.
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      open?.();
    });
    icon = document.createElementNS(SVG_NS, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', CHAT_GLYPH);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '2');
    path.setAttribute('stroke-linejoin', 'round');
    icon.append(path);
    // Native icons often sit in holder elements that carry the hover motion.
    let holder: Element = button;
    const nativeIcon = reference.querySelector('svg');
    const chain: Element[] = [];
    for (
      let node = nativeIcon?.parentElement;
      node && node !== reference;
      node = node.parentElement
    )
      chain.unshift(node);
    for (const native of chain) {
      const copy = shell(native);
      holder.append(copy);
      holder = copy;
    }
    holder.append(icon);
    badge = document.createElement('span');
    badge.setAttribute('aria-hidden', 'true');
    button.append(badge);
    const nativeItem = itemFor(reference, row);
    if (nativeItem === reference) item = button;
    else {
      const wrapper = shell(nativeItem);
      wrapper.classList.add(ITEM_CLASS);
      let inner: HTMLElement = wrapper;
      const ancestors: Element[] = [];
      for (
        let node = reference.parentElement;
        node && node !== nativeItem;
        node = node.parentElement
      )
        ancestors.unshift(node);
      for (const node of ancestors) {
        const copy = shell(node);
        inner.append(copy);
        inner = copy;
      }
      inner.append(button);
      item = wrapper;
    }
    visibility = followVisibility(reference, row, button);
    // Rows that space controls with empty elements get one between ours and theirs.
    const gap = [nativeItem.nextElementSibling, nativeItem.previousElementSibling].find(isSpacer);
    if (gap) {
      spacer = shell(gap, true);
      spacer.classList.add(ITEM_CLASS);
    }
  };

  return {
    /**
     * Shows the button for the start or launcher state, or removes it. Returns
     * whether it is on the page now.
     */
    render(view: ChatButtonView | null, ready: boolean, onOpen: () => void): boolean {
      open = onOpen;
      const found = view && ready ? slot() : null;
      const row = found?.before.parentElement;
      if (!view || !found || !row) {
        remove();
        return false;
      }
      const { reference, before } = found;
      if (builtFor !== reference || builtRow !== row || !button || !icon || !badge || !item)
        build(reference, row, found.classes ?? reference.className);
      const next = spacer ?? before;
      if (spacer && (spacer.parentElement !== row || spacer.nextElementSibling !== before))
        row.insertBefore(spacer, before);
      if (item!.parentElement !== row || item!.nextElementSibling !== next)
        row.insertBefore(item!, next);

      const label =
        view.kind === 'start'
          ? 'Watch together'
          : view.incomingCall
            ? 'Show chat, call waiting'
            : view.unread
              ? `Show chat, ${view.unread} new`
              : 'Show chat';
      if (button!.getAttribute('aria-label') !== label) button!.setAttribute('aria-label', label);

      // Same box and icon size as the native button; nothing painted behind the bubble.
      const box = reference.getBoundingClientRect();
      const color = getComputedStyle(reference).color;
      const css = [
        box.width ? `width: ${box.width}px !important; min-width: ${box.width}px !important` : '',
        box.height ? `height: ${box.height}px !important` : '',
        'position: relative !important',
        'display: inline-flex !important',
        'align-items: center !important',
        'justify-content: center !important',
        'box-sizing: border-box !important',
        'margin: 0 !important',
        'padding: 0 !important',
        'border: 0 !important',
        'background: transparent !important',
        'box-shadow: none !important',
        'cursor: pointer !important',
        `color: ${color} !important`,
      ]
        .filter(Boolean)
        .join('; ');
      if (button!.style.cssText !== css) button!.style.cssText = css;
      const glyph = glyphHeight(reference) || box.height * 0.5;
      const size = glyph ? `${Math.round(((glyph * 24) / GLYPH_SPAN) * 10) / 10}px` : '24px';
      const iconCss = `width: ${size} !important; height: ${size} !important; flex: none !important; display: block !important; overflow: visible !important; pointer-events: none !important;`;
      if (icon!.style.cssText !== iconCss) icon!.style.cssText = iconCss;

      const count = view.kind === 'launcher' ? Math.max(0, Math.min(99, view.unread)) : 0;
      const call = view.kind === 'launcher' && view.incomingCall;
      const text = call ? '' : count > 9 ? '9+' : count ? String(count) : '';
      if (badge!.textContent !== text) badge!.textContent = text;
      badge!.style.cssText = `display: ${call || count ? 'grid' : 'none'} !important; place-items: center; position: absolute; right: 12%; top: 12%; box-sizing: border-box; height: 14px; min-width: 14px; padding: 0 3px; border-radius: 99px; background: ${call ? '#2bd97c' : '#ff5a3c'}; color: #fff; font: 700 10px/1 system-ui, sans-serif; pointer-events: none;`;
      visibility?.refresh();
      return true;
    },
    /** Changes whenever the button would need placing again. */
    layoutKey(): string {
      visibility?.refresh();
      const found = slot();
      if (found && !references.has(found.reference)) references.set(found.reference, ++sequence);
      return `${found ? references.get(found.reference) : 0}:${item?.isConnected && (!spacer || spacer.isConnected) ? 'attached' : 'missing'}`;
    },
    dispose: remove,
  };
}
