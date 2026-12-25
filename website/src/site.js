// Copy buttons, e.g. for chrome://extensions (pages can't link to chrome:// addresses).
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Not copied';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 2000);
  });
}

// Chrome extensions don't run on phones or tablets, so say so beside the install steps.
if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) document.documentElement.classList.add('is-phone');
