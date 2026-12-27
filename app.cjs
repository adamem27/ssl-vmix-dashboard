// Startup file for hosting panels that run Node apps through Passenger (e.g. DirectAdmin "Node.js App").
// Passenger loads a CommonJS file, so this only hands over to the ES module server.
import('./server/dist/index.js').catch((err) => { console.error(err); process.exit(1); });
// Started by the VANTO program: when that ends, also by a crash, the server ends too and gives the port back.
if (process.connected) process.on('disconnect', () => process.kill(process.pid, 'SIGTERM'));
