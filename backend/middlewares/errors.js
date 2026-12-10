import { ZodError } from 'zod';
import { ServiceError } from '../services/core.js';

export function errorHandler(logger = console) {
  return (error, req, res, _next) => {
    if (res.headersSent) return res.end();
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Request failed';
    if (error instanceof ServiceError) ({ status, code, message } = error);
    else if (error instanceof ZodError || ['ValidationError', 'CastError', 'StrictModeError'].includes(error.name)) {
      status = 400; code = 'INVALID_INPUT'; message = 'Request fields do not match the API schema';
    } else if (error.type === 'entity.too.large') {
      status = 413; code = 'BODY_TOO_LARGE'; message = 'JSON body exceeds the size limit';
    } else if (error.type === 'entity.parse.failed') {
      status = 400; code = 'INVALID_JSON'; message = 'A valid JSON body is required';
    } else if (['encoding.unsupported', 'charset.unsupported'].includes(error.type)) {
      status = 415; code = 'UNSUPPORTED_MEDIA_TYPE'; message = 'Use uncompressed UTF-8 JSON';
    } else if (error.code === 11000) {
      status = 409; code = 'DUPLICATE_RECORD'; message = 'A record with that identity already exists';
    } else if (error.name === 'VersionError') {
      status = 409; code = 'VERSION_CONFLICT'; message = 'Reload the record before editing';
    } else if (['MongoServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError'].includes(error.name)) {
      status = 503; code = 'DATABASE_UNAVAILABLE'; message = 'Service temporarily unavailable';
    }
    if (status >= 500) logger.error(JSON.stringify({ event: 'request_failed', requestId: req.requestId, code }));
    res.status(status).json({ error: { code, message, requestId: req.requestId } });
  };
}
