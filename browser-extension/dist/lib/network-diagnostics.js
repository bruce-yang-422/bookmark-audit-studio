export function isBrowserRestrictedUrl(url) {
  try {
    const { hostname, pathname } = new URL(url);
    return hostname === 'chromewebstore.google.com' ||
      (hostname === 'chrome.google.com' && /^\/(?:u\/\d+\/)?webstore(?:\/|$)/i.test(pathname)) ||
      (hostname === 'microsoftedge.microsoft.com' && /^\/addons(?:\/|$)/i.test(pathname));
  } catch {
    return false;
  }
}

export function isCertificateOrTlsError(error) {
  const diagnostics = [error?.code, error?.message, error?.cause?.code, error?.cause?.message];
  return diagnostics.some((entry) => typeof entry === 'string' &&
    /\b(?:ERR_CERT_[A-Z_]+|ERR_SSL_[A-Z_]+|ERR_TLS_[A-Z_]+|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?)\b|\bcertificate (?:has expired|is not yet valid|verify failed|verification failed)\b|\b(?:TLS|SSL) handshake (?:failed|failure)\b/i.test(entry));
}
