import { BUILD_SHA as GENERATED_BUILD_SHA } from "./buildInfo.generated";

/** Short commit for the WIP label. The prebuild script resolves env, git, then this file. */
export const BUILD_SHA = GENERATED_BUILD_SHA;
