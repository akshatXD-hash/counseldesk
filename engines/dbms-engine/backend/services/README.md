# DBMS services

Import `dbms` from `index.js` after connecting and initializing MongoDB.
See the [integration guide](../../docs/dbms-services.md) for inputs, outputs,
transaction boundaries, rank coordination, authorization and errors.

`auth.service.js` manages persisted bearer sessions and refresh rotation.
`http-read.service.js` supplies bounded catalogue and owner-authorized report reads.
The HTTP controllers call existing transaction services for counselling mutations.
