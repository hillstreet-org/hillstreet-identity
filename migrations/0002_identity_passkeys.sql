create table "identityPasskey" ("id" text not null primary key, "name" text, "publicKey" text not null, "userId" text not null references "identityUser" ("id") on delete cascade, "credentialID" text not null, "counter" integer not null, "deviceType" text not null, "backedUp" integer not null, "transports" text, "createdAt" date, "aaguid" text);

create index "identityPasskey_userId_idx" on "identityPasskey" ("userId");

create index "identityPasskey_credentialID_idx" on "identityPasskey" ("credentialID");