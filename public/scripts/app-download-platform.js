(() => {
  const userAgent = navigator.userAgent || '';
  const isIPadOS = /Macintosh/i.test(userAgent) && navigator.maxTouchPoints > 1;
  const isIOS = /iPhone|iPad|iPod/i.test(userAgent) || isIPadOS;
  const isAndroid = /Android/i.test(userAgent);
  document.documentElement.dataset.appPlatform = isIOS ? 'ios' : isAndroid ? 'android' : 'other';
})();
