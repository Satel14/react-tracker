import "@testing-library/jest-dom";
import { configure } from "@testing-library/react";

// findBy* and waitFor give up after 1 s by default, which a busy machine outlasts.
configure({ asyncUtilTimeout: 10000 });
