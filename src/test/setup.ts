import "@testing-library/jest-dom/vitest";

import { beforeEach } from "vitest";
import { resetLocale } from "../lib/i18n";

beforeEach(() => resetLocale("en"));
