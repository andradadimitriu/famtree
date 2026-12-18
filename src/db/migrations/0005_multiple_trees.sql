CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `trees` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`owner_id` text NOT NULL,
	`root_person_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Seed the one account/tree every pre-existing row below gets backfilled
-- into — see specs/multiple_trees/spec.md "Migration". These ids are also
-- hardcoded as CURRENT_ACCOUNT_ID (src/db/queries.js) and the literal used
-- below, same pattern the old `rootId` constant used.
INSERT INTO `accounts` (`id`, `name`, `created_at`) VALUES ('0ff98d92-3c25-44c2-b4b1-31ccaa1de738', NULL, unixepoch());
--> statement-breakpoint
INSERT INTO `trees` (`id`, `name`, `owner_id`, `root_person_id`, `created_at`) VALUES ('a699aec7-8621-453d-a562-a7c6d72ab1d3', 'Family Tree', '0ff98d92-3c25-44c2-b4b1-31ccaa1de738', 'eleanor-whitfield', unixepoch());
--> statement-breakpoint
-- `people` and `photos` have a genuine FK cycle (people.profile_photo_id
-- -> photos.id, photos.person_id -> people.id), and better-sqlite3 here
-- enforces foreign keys by default. On a database that already has rows
-- in these tables (unlike a fresh clone, which runs this before any
-- `db:seed`), the DROP/CREATE/RENAME dance below needs `foreign_keys`
-- genuinely OFF for its whole duration to avoid a spurious violation on
-- the cycle — and that pragma is a no-op once a transaction is open
-- (`defer_foreign_keys` doesn't help either: tested against this exact
-- cycle, it still fails at COMMIT). So applying this migration to a
-- populated database needs `sqlite.pragma('foreign_keys = OFF')` set
-- *before* the migration runner's own `BEGIN` — `drizzle-kit migrate`
-- can't do that itself, so this one-time migration was applied via a
-- small script that opens the db, disables the pragma, then calls
-- drizzle-orm's `migrate()` directly. A fresh clone with no existing
-- data never hits this (no rows, nothing to violate), so plain
-- `npm run db:migrate` is fine for anyone bootstrapping from scratch.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_people` (
	`id` text NOT NULL,
	`tree_id` text NOT NULL,
	`name` text NOT NULL,
	`born` text,
	`died` text,
	`bio` text,
	`profile_photo_id` integer,
	PRIMARY KEY(`tree_id`, `id`),
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`profile_photo_id`) REFERENCES `photos`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_people`("id", "tree_id", "name", "born", "died", "bio", "profile_photo_id") SELECT "id", 'a699aec7-8621-453d-a562-a7c6d72ab1d3', "name", "born", "died", "bio", "profile_photo_id" FROM `people`;--> statement-breakpoint
DROP TABLE `people`;--> statement-breakpoint
ALTER TABLE `__new_people` RENAME TO `people`;--> statement-breakpoint
CREATE TABLE `__new_marriages` (
	`id` text NOT NULL,
	`tree_id` text NOT NULL,
	`spouse1_id` text NOT NULL,
	`spouse2_id` text,
	PRIMARY KEY(`tree_id`, `id`),
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tree_id`,`spouse1_id`) REFERENCES `people`(`tree_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tree_id`,`spouse2_id`) REFERENCES `people`(`tree_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_marriages`("id", "tree_id", "spouse1_id", "spouse2_id") SELECT "id", 'a699aec7-8621-453d-a562-a7c6d72ab1d3', "spouse1_id", "spouse2_id" FROM `marriages`;--> statement-breakpoint
DROP TABLE `marriages`;--> statement-breakpoint
ALTER TABLE `__new_marriages` RENAME TO `marriages`;--> statement-breakpoint
CREATE TABLE `__new_parentage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tree_id` text NOT NULL,
	`marriage_id` text NOT NULL,
	`child_id` text NOT NULL,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tree_id`,`marriage_id`) REFERENCES `marriages`(`tree_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tree_id`,`child_id`) REFERENCES `people`(`tree_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_parentage`("id", "tree_id", "marriage_id", "child_id") SELECT "id", 'a699aec7-8621-453d-a562-a7c6d72ab1d3', "marriage_id", "child_id" FROM `parentage`;--> statement-breakpoint
DROP TABLE `parentage`;--> statement-breakpoint
ALTER TABLE `__new_parentage` RENAME TO `parentage`;--> statement-breakpoint
CREATE TABLE `__new_photos` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tree_id` text NOT NULL,
	`person_id` text,
	`marriage_id` text,
	`file_path` text NOT NULL,
	`caption` text,
	`taken_year` integer,
	FOREIGN KEY (`tree_id`) REFERENCES `trees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tree_id`,`person_id`) REFERENCES `people`(`tree_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`tree_id`,`marriage_id`) REFERENCES `marriages`(`tree_id`,`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_photos`("id", "tree_id", "person_id", "marriage_id", "file_path", "caption", "taken_year") SELECT "id", 'a699aec7-8621-453d-a562-a7c6d72ab1d3', "person_id", "marriage_id", "file_path", "caption", "taken_year" FROM `photos`;--> statement-breakpoint
DROP TABLE `photos`;--> statement-breakpoint
ALTER TABLE `__new_photos` RENAME TO `photos`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
