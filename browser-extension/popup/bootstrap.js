function mountPopup() {
  import('./main.js').catch(error => console.error('Quick-save popup failed to start', error));
}

// Chromium waits for the document load before showing the toolbar popup.
// Load the form and its resources after that point.
if (document.readyState === 'complete') {
  mountPopup();
} else {
  window.addEventListener('load', mountPopup, { once: true });
}
