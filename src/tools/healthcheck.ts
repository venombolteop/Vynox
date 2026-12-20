import { probeContainerHealth } from './container-health.js';

if (!probeContainerHealth()) {
  console.error('VenomMusic Next has no fresh readiness heartbeat.');
  process.exitCode = 1;
}
