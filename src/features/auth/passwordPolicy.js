export const MIN_PASSWORD_LENGTH = 8;
export const SHORT_PASSWORD_MESSAGE = 'Пароль должен быть не короче 8 символов';

export const passwordTooShort = (value) => String(value || '').trim().length < MIN_PASSWORD_LENGTH;
