# Middleware

Authentication resolves opaque bearer sessions from Atlas. Role checks separate
students, administrators and internal workers. Rate limits use atomic MongoDB
counters with TTL cleanup. Error handling returns sanitized JSON and request IDs.
