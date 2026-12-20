// First Super Admin. Only a bcrypt HASH is stored here, never the plain password.
// Optional override: set BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD_HASH / BOOTSTRAP_ADMIN_NAME on the server.
export const INITIAL_ADMIN = {
  email: 'zunnurain224@gmail.com',
  fullName: 'Super Administrator',
  passwordHash: '$2a$12$I70QQW/VBftPxulhPv9Cw.lOCgfWWmlOTLZhCvOMmU9M5Gd5wyVeu',
};
