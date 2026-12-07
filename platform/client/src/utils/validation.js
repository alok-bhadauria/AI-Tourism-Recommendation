export function validateEmail(email) {
  if (!email) return false;
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(email.trim());
}

export function validatePassword(password) {
  if (!password) return { isValid: false, error: 'Password is required.' };
  if (password.length < 8) return { isValid: false, error: 'Password must be at least 8 characters.' };
  if (password.length > 128) return { isValid: false, error: 'Password cannot exceed 128 characters.' };
  if (!/[A-Z]/.test(password)) return { isValid: false, error: 'Include at least one uppercase letter.' };
  if (!/[a-z]/.test(password)) return { isValid: false, error: 'Include at least one lowercase letter.' };
  if (!/[0-9]/.test(password)) return { isValid: false, error: 'Include at least one numeric digit.' };
  if (!/[!@#$%^&*(),.?":{}|<>_\-[\]\\/+~`;']/.test(password)) {
    return { isValid: false, error: 'Include at least one special character.' };
  }
  return { isValid: true, error: '' };
}
