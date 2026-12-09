import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

const requiredVariables = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
const missingVariables = requiredVariables.filter(name => !process.env[name]?.trim());

if (missingVariables.length > 0) {
  throw new Error(`Missing MySQL configuration: ${missingVariables.join(', ')}`);
}

const mysql = {
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  username: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  dialect: 'mysql',
};

export default {
  development: { ...mysql },
  test: { ...mysql },
  production: { ...mysql },
};
