# Project databases

Open **Database** from the `+` menu in a project thread. Save one or more PostgreSQL, MySQL, MongoDB, or Redis connections for that project, then select a connection to test it, browse its tables, collections or keys, and run a read query. You can edit or remove saved connections. When editing, leave the password blank to keep the stored password. Connection settings stay on the environment hosting the project; passwords are stored in its secret store.

Use TLS for remote MySQL connections that authenticate with a password. MySQL 8 connections to loopback can use the server's public key without TLS.
For MongoDB users created in `admin`, set **Authentication database** to `admin` while keeping **Database** set to the database you want to browse.

SQL queries can be `SELECT` statements. For MongoDB, enter a JSON object with a collection and filter, for example `{"collection":"users","filter":{}}`. For Redis, enter a JSON object with a key and type, for example `{"key":"session:123","type":"hash"}`; supported types are string, hash, list, set and zset. You can preview rows from an object; PostgreSQL and MySQL tables also offer a column list. Results are paged at 100 rows. Data and schema changes are not available in this panel.

Use **Add to chat** on an object or **Ask chat about query** on a result to place its name and query in the current chat draft. Review the draft before sending it. Query rows and connection passwords are not added to the chat automatically.
