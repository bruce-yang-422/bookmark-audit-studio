// Executed within the extension page through DevTools Runtime.evaluate.
export function auditVisibleContrast() {
  const parse = (value) => value.startsWith('rgb') ? value.match(/[\d.]+/g)?.map(Number) : null;
  const luminance = (rgb) => rgb.slice(0, 3).reduce((sum, component, index) => {
    const channel = component / 255;
    return sum + [0.2126, 0.7152, 0.0722][index] *
      (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
  const blend = (top, bottom) => {
    const alpha = top[3] ?? 1;
    return top.slice(0, 3).map((component, i) => component * alpha + bottom[i] * (1 - alpha));
  };
  const failures = new Map();
  for (const element of document.querySelectorAll('body *')) {
    if (!(element instanceof HTMLElement) || !element.getClientRects().length ||
        element.closest(':disabled, [aria-disabled=true], .brand, style, script')) continue;
    const style = getComputedStyle(element);
    if (style.visibility !== 'visible') continue;
    const direct = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE)
      .map(({ textContent }) => textContent).join('').trim();
    const text = element.matches('select') ? element.selectedOptions[0]?.textContent
      : (element.matches('input, textarea') ? element.value || element.placeholder : direct);
    if (!text || element.matches('option,input[type=color],input[type=file],input[type=checkbox],input[type=radio]')) continue;
    const layers = [];
    for (let cursor = element; cursor; cursor = cursor.parentElement) {
      const layer = parse(getComputedStyle(cursor).backgroundColor);
      if (layer) layers.push(layer);
      if (layer && (layer[3] ?? 1) === 1) break;
    }
    const background = layers.reverse().reduce((bottom, top) => blend(top, bottom), [255, 255, 255]);
    const foreground = parse(element.matches(':placeholder-shown')
      ? getComputedStyle(element, '::placeholder').color : style.color);
    if (!foreground) continue;
    const fontSize = parseFloat(style.fontSize);
    const minimum = fontSize >= 24 || (fontSize >= 18.667 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const [dark, light] = [luminance(blend(foreground, background)), luminance(background)].sort((a, b) => a - b);
    const contrast = (light + 0.05) / (dark + 0.05);
    const label = element.id || element.tagName + '.' + [...element.classList].join('.');
    if (contrast < minimum) failures.set([label, foreground, background].join(':'), {
      label, text: text.slice(0, 60), contrast: Number(contrast.toFixed(2)), minimum,
    });
  }
  for (const selector of ['#filterSearch', '#filterStatus', '#syncActionMode', '#globalScan']) {
    const element = document.querySelector(selector);
    if (!element?.getClientRects().length) continue;
    const style = getComputedStyle(element);
    const border = parse(style.borderTopColor);
    const surface = parse(style.backgroundColor);
    if (!border || !surface || style.borderTopStyle === 'none') continue;
    const [dark, light] = [luminance(border), luminance(surface)].sort((a, b) => a - b);
    const contrast = (light + 0.05) / (dark + 0.05);
    if (contrast < 3) failures.set(selector + ':border', { label: selector, contrast: Number(contrast.toFixed(2)), minimum: 3 });
  }
  return [...failures.values()];
}
