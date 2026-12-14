/**
 * Utilidades de formato y log en consola
 */

const colors = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
  gray: '\x1b[90m'
};

export const logger = {
  info: (msg) => console.log(`${colors.cyan}ℹ${colors.reset} ${msg}`),
  success: (msg) => console.log(`${colors.green}✔${colors.reset} ${msg}`),
  warn: (msg) => console.warn(`${colors.yellow}⚠${colors.reset} ${msg}`),
  error: (msg) => console.error(`${colors.red}✖${colors.reset} ${msg}`),
  step: (step, total, msg) => console.log(`${colors.blue}[${step}/${total}]${colors.reset} ${msg}`),
  dim: (msg) => console.log(`${colors.dim}${msg}${colors.reset}`),
  banner: (title) => {
    const line = '═'.repeat(60);
    console.log(`\n${colors.cyan}${line}`);
    console.log(`  ${colors.bold}${title}${colors.reset}`);
    console.log(`${colors.cyan}${line}${colors.reset}\n`);
  }
};
