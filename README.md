# famtree

A family tree app: Next.js, with trees stored in DynamoDB.

## Run it locally

Needs Node 22 or later, and Docker.

```sh
npm install
npm run db:up     # starts DynamoDB Local and creates the tables
npm run db:seed   # optional: fills your newest tree with a sample family
npm run dev
```

`db:seed` replaces everything already in that tree.

Local data is kept in a Docker volume, and photos in `data/uploads`. No AWS
account is needed: `.env.development` points the app at DynamoDB Local.

- `npm run db:down` stops the database and keeps its data.
- `docker compose down --volumes` also deletes the data.

## Test

```sh
npm run db:up
npm test
```

Tests use their own temporary tables, never your local data or AWS.

## AWS

See [infra/aws/README.md](infra/aws/README.md) and
[the plan for running on AWS](specs/todo/aws-app-code/spec.md).
