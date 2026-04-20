/**
 * build.js — esbuild-based build script for Location Scraper extension.
 *
 * Bundles source modules into single output files for content scripts and sidebar.
 * The service worker already uses native ES modules and doesn't need bundling.
 *
 * Usage:
 *   node build.js          — one-shot production build
 *   node build.js --watch  — watch mode for development
 */
const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const isWatch = process.argv.includes("--watch");

// Content script: location_modes_runtime source modules → single IIFE bundle
const contentScriptEntry = path.resolve(__dirname, "content_script/src/entry.js");

// Sidebar: source modules → single IIFE bundle
const sidebarEntry = path.resolve(__dirname, "sidebar/src/entry.js");

const bundles = [];

// Only build content script bundle if source modules exist
if (fs.existsSync(contentScriptEntry)) {
	bundles.push({
		entryPoints: [contentScriptEntry],
		bundle: true,
		outfile: path.resolve(__dirname, "content_script/location_modes_runtime.js"),
		format: "iife",
		target: ["chrome110"],
		minify: false, // keep readable for debugging
		sourcemap: false,
		logLevel: "info"
	});
}

// Only build sidebar bundle if source modules exist
if (fs.existsSync(sidebarEntry)) {
	bundles.push({
		entryPoints: [sidebarEntry],
		bundle: true,
		outfile: path.resolve(__dirname, "sidebar/sidebar.js"),
		format: "iife",
		target: ["chrome110"],
		minify: false,
		sourcemap: false,
		logLevel: "info"
	});
}

async function run() {
	if (bundles.length === 0) {
		console.log("No source modules found — nothing to bundle.");
		console.log("  Looked for: content_script/src/entry.js");
		console.log("              sidebar/src/entry.js");
		console.log("");
		console.log("The extension is currently using pre-built files directly.");
		console.log("Once Phase 6 (file splitting) is complete, re-run this build.");
		return;
	}

	for (const config of bundles) {
		if (isWatch) {
			const ctx = await esbuild.context(config);
			await ctx.watch();
			console.log(`Watching ${config.entryPoints[0]} → ${config.outfile}`);
		} else {
			const result = await esbuild.build(config);
			const outSize = fs.statSync(config.outfile).size;
			console.log(`Built ${path.basename(config.outfile)} (${(outSize / 1024).toFixed(1)} KB)`);
		}
	}

	if (!isWatch) {
		console.log("\nBuild complete.");
	}
}

run().catch(function(err) {
	console.error("Build failed:", err);
	process.exit(1);
});
