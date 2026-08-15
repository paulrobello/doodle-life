SHELL := /bin/bash

.PHONY: setup build test lint fmt fmt-check typecheck evaluate evaluate-real ci-evaluation checkall pre-commit pre-commit-update dev test-browser test-browser-headed run-shot

setup:
	bun install --frozen-lockfile

build:
	bun run build

test:
	bun run test

lint:
	bun run lint

fmt:
	bun run format

fmt-check:
	bun run format:check

typecheck:
	bun run typecheck

evaluate:
	@bun run evaluate

evaluate-real:
	@bun run evaluate:real

ci-evaluation:
	bun run --cwd packages/evaluation checkall
	bun run --cwd packages/evaluation baseline:real

test-browser:
	PLAYWRIGHT_HEADLESS=1 bun run test:browser

test-browser-headed:
	PLAYWRIGHT_HEADLESS=0 bun run test:browser --grep-invert @screenshot

run-shot:
	PLAYWRIGHT_HEADLESS=1 bun run test:browser --grep @screenshot --project desktop-chrome

checkall: fmt-check lint typecheck test build test-browser

pre-commit:
	pre-commit run --all-files

pre-commit-update:
	pre-commit autoupdate

dev:
	bun run dev
