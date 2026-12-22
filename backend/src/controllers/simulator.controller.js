import { demoSimulator } from '../services/simulator.service.js';

export const handleGetSimulatorStatus = (req, res) => {
  return res.status(200).json(demoSimulator.getStatus());
};

export const handleStartSimulator = async (req, res, next) => {
  try {
    const status = await demoSimulator.start({
      intervalMs: req.body?.intervalMs,
      oversLimit: req.body?.oversLimit,
    });
    return res.status(200).json(status);
  } catch (err) {
    return next(err);
  }
};

export const handleStopSimulator = (req, res) => {
  const status = demoSimulator.stop();
  return res.status(200).json(status);
};

export const handleSimulatorTick = async (req, res, next) => {
  try {
    const result = await demoSimulator.tick();
    if (!result) {
      return res.status(409).json({
        error: 'ConflictError',
        message: 'A simulated delivery is already in progress.',
      });
    }
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
};
