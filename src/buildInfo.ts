import { BUILD_SHA as GENERATED_BUILD_SHA, SOURCE_SHA as GENERATED_SOURCE_SHA } from "./buildInfo.generated";

/** Short commit for the WIP label. The prebuild script resolves env, git, then this file. */
export const BUILD_SHA = GENERATED_BUILD_SHA;
/** Release commit published by the stamp build. Equal to BUILD_SHA unless a host commit env var wins. */
export const SOURCE_SHA = GENERATED_SOURCE_SHA;
