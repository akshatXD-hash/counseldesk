# Controllers

`api.controller.js` maps validated HTTP inputs to E1 services and paginated reads.
Authenticated middleware supplies actors; the request body cannot select a role.
Transactions and counselling invariants remain in the service layer.
