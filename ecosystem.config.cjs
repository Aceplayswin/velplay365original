const path = require('path');

const root = __dirname;

function nextApp(name, directory, port) {
  return {
    name,
    cwd: path.join(root, directory),
    script: path.join(root, directory, 'node_modules', 'next', 'dist', 'bin', 'next'),
    args: `start -H 127.0.0.1 -p ${port}`,
    interpreter: 'node',
    env: {
      NODE_ENV: 'production',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    autorestart: true,
    max_memory_restart: '600M',
    time: true,
  };
}

module.exports = {
  apps: [
    {
      name: 'velplay360-api',
      cwd: path.join(root, 'api'),
      script: path.join(root, 'api', '.venv', 'bin', 'daphne'),
      args: '-b 127.0.0.1 -p 5000 config.asgi:application',
      interpreter: 'none',
      env: {
        NODE_ENV: 'production',
        PORT: '5000',
        PYTHONUNBUFFERED: '1',
      },
      autorestart: true,
      max_memory_restart: '900M',
      kill_timeout: 10000,
      time: true,
    },
    nextApp('velplay360-web', 'web', 3000),
    nextApp('velplay360-admin', 'admin', 3002),
    nextApp('velplay360-affiliate', 'affiliate', 3003),
    nextApp('velplay360-agent', 'agent', 3004),
    nextApp('velplay360-affiliate-manager', 'affiliate-manager', 3005),
  ],
};
