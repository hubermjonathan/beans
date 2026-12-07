---
name: verify-lifecycle
description: Verify a change to deleting a bean or to backups. Use when a change touches the archive a delete writes, what a delete removes, the nightly or manual backup, pruning, or how either one handles a failure.
---

# Verify lifecycle

Covers `apps/host/src/lifecycle.ts`.

Check each claim on a host from the `verify-host` skill, with beans whose chat and shared volumes hold files. No check needs a signed-in bean: write the files with `docker exec`.

## Check a claim

- **Delete:** `beans bean delete <bean>` prints the archive's path, `<home>/archive/<bean>-<local time>`. The archive holds `bean.json`, each chat's `messages.json`, each chat volume as `chats/<id>/files` without logins and caches, and the shared volume whole as `shared`. `find <archive> -perm -u+w` finds nothing. The bean's containers, volumes, and rows are gone.
- **Backup:** `beans backup`, and the host at 03:00 local every night, write `<home>/backups/<local date>` with a `VACUUM INTO` copy of `beans.db` and the home's volumes. `PRAGMA integrity_check` on the copy says `ok`. A backup copies only this home's volumes and creates none. It keeps the newest 14 dated folders and leaves other names alone.
- **Failures:** a failed delete leaves no archive and keeps the bean. A failed backup leaves the day's earlier backup as it was and no `.partial` folder. Make a copy fail two ways: an unreadable file in a volume (`docker exec --user root <container> chmod 000 <file>`), and Docker cut off from the host (below).
- **Concurrency:** two `beans backup` at once both succeed and leave one good day folder. Run them together about 10 times.
- **Nightly:** the 03:00 run follows the host's time zone. Prove it with a throwaway test that sets `TZ` and moves the test clock to 03:00, once in a zone east of UTC and once in a zone west.

## Cut one host off from Docker

A Docker failure must fail the operation, not skip a volume. To cut one host off while other hosts keep the VM:

1. Make a folder with a `config.json` of `{}`, and a symlink in it to the VM's socket: `ln -sfn ~/.colima/beans/docker.sock <folder>/d.sock`.
2. Add a context to it with the name the host uses: `DOCKER_CONFIG=<folder> docker context create colima-beans --docker host=unix://<folder>/d.sock`.
3. Start the host with `DOCKER_CONFIG=<folder>`.
4. To cut it off, point the symlink at a path that doesn't exist. Point it back when you're done.

## Traps

- Under `it.effect`, the test clock starts at 1970-01-01 UTC, which is 1969-12-31 in a zone west of UTC. Date a test's backup folders in 1960, so pruning keeps the new one. Moving `TestClock` across years runs every scheduled loop once per minute between, and the test hangs.
- A day folder's name and an archive's stamp use the host's local time. Check them in the evening in a zone west of UTC, when the UTC date is a day ahead.
