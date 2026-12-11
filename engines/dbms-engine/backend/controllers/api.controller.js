export function createApiController({ engine, reads }) {
  const context = req => ({ actor: req.auth.actor, requestId: req.requestId });
  const student = req => ({ ...context(req), studentId: req.auth.actor.id, ...req.input.params });
  return {
    colleges: async (req, res) => res.json(await reads.colleges(req.input.query)),
    college: async (req, res) => res.json(await reads.college(req.input.params.collegeId)),
    branches: async (req, res) => res.json(await reads.branches(req.input.params.collegeId, req.input.query)),
    pools: async (req, res) => res.json(await reads.pools(req.input.query)),
    rounds: async (req, res) => res.json(await reads.rounds(req.input.query)),
    round: async (req, res) => res.json(await reads.round(req.input.params.roundId)),
    getPreferences: async (req, res) => res.json(await reads.preferences(student(req))),
    savePreferences: async (req, res) => res.json(await engine.preferences.save({ ...student(req), ...req.input.body })),
    lockPreferences: async (req, res) => res.json(await engine.preferences.lock(student(req))),
    result: async (req, res) => res.json(await engine.reports.result(student(req))),
    history: async (req, res) => res.json(await reads.history({ ...student(req), ...req.input.query })),
    decide: async (req, res) => res.json(await engine.allocations.decide({ ...context(req), ...req.input.params, ...req.input.body })),
    createStudent: async (req, res) => res.status(201).json(await engine.catalogue.createStudent({ ...req.input.body, ...context(req) })),
    verifyStudent: async (req, res) => res.json(await engine.catalogue.verifyStudent({ ...req.input.body, ...req.input.params, ...context(req) })),
    createCollege: async (req, res) => res.status(201).json(await engine.catalogue.createCollege({ ...req.input.body, ...context(req) })),
    createBranch: async (req, res) => res.status(201).json(await engine.catalogue.createBranch({ ...req.input.body, ...context(req) })),
    createRules: async (req, res) => res.status(201).json(await engine.catalogue.createRules({ ...req.input.body, ...context(req) })),
    configurePool: async (req, res) => res.json(await engine.catalogue.configurePool({ ...req.input.body, ...context(req) })),
    createRound: async (req, res) => res.status(201).json(await engine.catalogue.createRound({ ...req.input.body, ...context(req) })),
    transition: async (req, res) => res.json(await engine.rounds.transition({ ...req.input.params, ...req.input.body, ...context(req) })),
    auditHistory: async (req, res) => res.json(await reads.auditHistory({ ...req.input.query, ...context(req) })),
    reconcile: async (req, res) => res.json(await engine.reports.reconcile({ ...req.input.query, ...context(req) })),
    pending: async (req, res) => res.json(await reads.pendingStudents(req.input.params.roundId, req.input.query)),
    process: async (req, res) => res.json(await engine.allocations.processStudent({ ...req.input.params, ...req.input.body, actor: req.worker, requestId: req.requestId })),
  };
}
