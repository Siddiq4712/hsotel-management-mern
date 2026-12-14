export function signInRequestMessage(error, fallback = 'Unable to sign in. Try again.') {
  const message = error.response?.data?.message;
  if (typeof message === 'string' && message.trim()) return message;
  if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
    return 'The server took too long to respond. Try again.';
  }
  if (!error.response && (error.request || error.code === 'ERR_NETWORK')) {
    return 'Cannot reach the sign-in server. Check your connection and try again.';
  }
  if (error.response?.status === 429) return 'Too many sign-in attempts. Try again later.';
  if (error.response?.status >= 500) return 'Sign-in is temporarily unavailable. Try again later.';
  return fallback;
}

export function googleSignInMessage(code) {
  switch (code) {
    case 'access_denied':
      return 'Google sign-in was interrupted or expired. Start sign-in again.';
    case 'not_registered':
      return 'This Google account could not be linked to a hostel account. Use your registered Google account or contact your administrator.';
    case 'account_inactive':
      return 'Your account is inactive. Contact your administrator.';
    case 'invalid_role':
      return 'Your account does not have valid permissions. Contact your administrator.';
    case 'server_error':
      return 'Google sign-in is temporarily unavailable. Try again later.';
    default:
      return 'Google sign-in could not be completed. Please try again.';
  }
}
