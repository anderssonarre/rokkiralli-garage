CREATE TABLE "garage_users" (
	"id" text PRIMARY KEY NOT NULL,
	"owner" text NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"recovery_hash" text NOT NULL,
	"auth_version" integer DEFAULT 1 NOT NULL,
	"created_at" bigint NOT NULL
);

CREATE TABLE "garage_chunks" (
	"user_id" text NOT NULL,
	"hash" text NOT NULL,
	"size" integer NOT NULL,
	"ready" integer DEFAULT 0 NOT NULL,
	"created_at" bigint NOT NULL,
	PRIMARY KEY("user_id", "hash"),
	FOREIGN KEY ("user_id") REFERENCES "garage_users"("id") ON UPDATE no action ON DELETE cascade
);

CREATE TABLE "garage_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"expires_at" bigint NOT NULL
);

CREATE TABLE "garage_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"auth_version" integer NOT NULL,
	"expires_at" bigint NOT NULL,
	FOREIGN KEY ("user_id") REFERENCES "garage_users"("id") ON UPDATE no action ON DELETE cascade
);

CREATE TABLE "garage_snapshots" (
	"user_id" text PRIMARY KEY NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"manifest" text,
	"previous" text,
	"updated_at" bigint,
	FOREIGN KEY ("user_id") REFERENCES "garage_users"("id") ON UPDATE no action ON DELETE cascade
);

CREATE INDEX "garage_session_user" ON "garage_sessions" ("user_id");

CREATE UNIQUE INDEX "garage_username_owner" ON "garage_users" ("owner","username");
