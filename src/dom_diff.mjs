/**
 * Lightweight HTML interactive-element extractor.
 * Strips <script>, <style>, and layout bloat so healing prompts stay tiny (<500 tokens).
 */

function parseAttrs(attrString) {
  const attrs = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m;
  while ((m = re.exec(attrString)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

export function extractInteractiveElements(html) {
  // Unwrap declarative shadow DOM templates so their inner controls are scanned
  const unwrapped = html.replace(/<template\b[^>]*shadowroot(?:mode)?\s*=\s*["']?open["']?[^>]*>([\s\S]*?)<\/template>/gi, '$1');

  // Strip scripts, styles, comments, and SVGs to minimize token cost
  const cleaned = unwrapped
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const elements = [];

  // Self-closing or void interactive tags (input)
  const inputRe = /<input\b([^>]*)>/gi;
  let m;
  while ((m = inputRe.exec(cleaned)) !== null) {
    const attrs = parseAttrs(m[1]);
    const inputType = (attrs.type || 'text').toLowerCase();
    const inferredRole = {
      checkbox: 'checkbox',
      radio: 'radio',
      submit: 'button',
      button: 'button',
      reset: 'button',
      range: 'slider',
      search: 'searchbox',
      number: 'spinbutton',
    }[inputType] || 'textbox';
    elements.push({
      tag: 'input',
      role: attrs.role || inferredRole,
      id: attrs.id || '',
      className: attrs.class || '',
      type: inputType,
      ariaLabel: attrs['aria-label'] || '',
      testId: attrs['data-testid'] || '',
      text: attrs.placeholder || '',
    });
  }

  // Paired interactive tags: button, select, a, textarea
  const pairedRe = /<(button|select|a|textarea)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  while ((m = pairedRe.exec(cleaned)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = parseAttrs(m[2]);
    const innerText = m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const defaultRole = { button: 'button', select: 'combobox', a: 'link', textarea: 'textbox' }[tag] || tag;
    elements.push({
      tag,
      role: attrs.role || defaultRole,
      id: attrs.id || '',
      className: attrs.class || '',
      type: attrs.type || '',
      ariaLabel: attrs['aria-label'] || '',
      testId: attrs['data-testid'] || '',
      text: innerText.slice(0, 80),
    });
  }

  // Surface contenteditable rich-text regions as editable textboxes
  const ceRe = /<([a-z0-9-]+)\b([^>]*\bcontenteditable(?:\s*=\s*(?:"true"|'true'|""|''|true))?(?=[\s/>])[^>]*)>([\s\S]*?)<\/\1>/gi;
  while ((m = ceRe.exec(cleaned)) !== null) {
    const tag = m[1].toLowerCase();
    if (['input', 'textarea', 'select', 'button', 'a'].includes(tag)) continue;
    const attrs = parseAttrs(m[2]);
    if (String(attrs.contenteditable || '').toLowerCase() === 'false') continue;
    const innerText = m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    elements.push({
      tag,
      role: attrs.role || 'textbox',
      id: attrs.id || '',
      className: attrs.class || '',
      type: 'contenteditable',
      ariaLabel: attrs['aria-label'] || '',
      testId: attrs['data-testid'] || '',
      text: innerText.slice(0, 80),
    });
  }

  // Surface iframe boundaries so the healer sees embedded-frame contexts
  const iframeRe = /<iframe\b([^>]*)>/gi;
  while ((m = iframeRe.exec(cleaned)) !== null) {
    const attrs = parseAttrs(m[1]);
    elements.push({
      tag: 'iframe',
      role: 'iframe',
      id: attrs.id || '',
      className: attrs.class || '',
      type: 'iframe',
      ariaLabel: attrs['aria-label'] || attrs.title || '',
      testId: attrs['data-testid'] || '',
      text: (attrs.title || attrs.name || attrs.src || '').slice(0, 80),
    });
  }

  return elements;
}

export function matchLocator(locator, elements) {
  if (!locator) return null;
  if (locator.kind === 'testId') {
    return elements.find((el) => el.testId === locator.value) || null;
  }
  if (locator.kind === 'label') {
    return elements.find((el) => el.ariaLabel.toLowerCase() === locator.value.toLowerCase()) || null;
  }
  if (locator.kind === 'placeholder') {
    return elements.find((el) => el.tag === 'input' && el.text.toLowerCase() === locator.value.toLowerCase()) ||
      elements.find((el) => el.tag === 'textarea' && el.text.toLowerCase() === locator.value.toLowerCase()) ||
      null;
  }
  if (locator.kind === 'role') {
    return (
      elements.find(
        (el) =>
          el.role.toLowerCase() === locator.value.toLowerCase() &&
          (!locator.name ||
            el.text.toLowerCase() === locator.name.toLowerCase() ||
            el.ariaLabel.toLowerCase() === locator.name.toLowerCase())
      ) || null
    );
  }
  if (locator.kind === 'css') {
    const v = locator.value;
    if (v.startsWith('#')) return elements.find((el) => el.id === v.slice(1)) || null;
    if (v.startsWith('.')) return elements.find((el) => el.className.split(/\s+/).includes(v.slice(1))) || null;
    const tagClass = v.match(/^([a-z]+)\.(.+)$/i);
    if (tagClass) {
      return (
        elements.find(
          (el) => el.tag === tagClass[1].toLowerCase() && el.className.split(/\s+/).includes(tagClass[2])
        ) || null
      );
    }
  }
  return null;
}

export function isUnstableId(id) {
  if (!id) return false;
  // React 18/19 useId, Radix UI, HeadlessUI, or long random hex/hash IDs
  return /^([_:]r[a-z0-9]+[:_-]|radix-|headlessui-)/i.test(id) || /[a-f0-9]{12,}/i.test(id);
}

export function compactDomForLlm(elements, { dedupe = true } = {}) {
  const counts = new Map();
  const ordered = [];
  for (const el of elements) {
    const sig = `${el.tag}|${el.role}|${el.testId}|${el.ariaLabel}|${el.text}`;
    if (dedupe) {
      if (counts.has(sig)) {
        counts.set(sig, counts.get(sig) + 1);
        continue;
      }
      counts.set(sig, 1);
    }
    ordered.push({ el, sig });
  }
  return ordered
    .map(({ el, sig }, idx) => {
      const parts = [`[${idx}] <${el.tag}>`, `role=${el.role}`];
      if (el.testId) parts.push(`data-testid="${el.testId}"`);
      if (el.ariaLabel) parts.push(`aria-label="${el.ariaLabel}"`);
      if (el.id && !isUnstableId(el.id)) parts.push(`id="${el.id}"`);
      if (el.text) parts.push(`text="${el.text}"`);
      const n = counts.get(sig) || 1;
      if (dedupe && n > 1) parts.push(`count=${n} (ambiguous)`);
      return parts.join(' ');
    })
    .join('\n');
}
