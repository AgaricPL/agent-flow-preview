# Verification in protocol 2

Update the CLI, MCP server and skill together and restart clients. Finish existing runs before updating. Historical reports remain readable. New verification requires JSON assertions even for plain test criteria.

1. Define one observable result per criterion. For a visual change choose screenshot. For bugs add regression=true. Set the expected result independently of the observed result.
2. During impl, before editing, register the original screenshot with phase=before. For a regression register failing test JSON with phase=before. Use a separate criterion for each view. Mark a genuinely new view with newPage=true. Document an unavailable baseline using baselineReason. Missing final proof still blocks delivery.
3. At Evidence register phase=after for the final screenshot. For every criterion attach a JSON check from the same attempt. Use the same criterionId and a fresh evidence id. For visual criteria attach test, api or measurement JSON. Otherwise match the verification kind. Plain text logs are supporting evidence only.
4. Example test output from a count assertion follows. Write it under staging_dir using the runner's observed value.

    {"expected":3,"actual":3,"check":"Number of filtered records"}

Values must be booleans, finite numbers or nonempty strings up to 2000 characters. Types must match. A failed comparison requires a fix and fresh proof. A regression also requires the same expected value and kind on the failing baseline. Agent Flow compares supplied data and checks file integrity. It cannot certify that an external test was honestly authored or that images depict the intended scenario. Inspect both. Capture generates assertion.json directly from Playwright's outcome.

Use matching synthetic data and image dimensions for comparisons. The portable report offers side by side, a draggable split and a difference view (unchanged pixels are black). Different dimensions disable the last two modes. A visual difference is descriptive and never counts as a functional check.

VERIFIED means evidence and assertion passed. FAILED indicates a failed check. BLOCKED records a concrete obstacle. NOT VERIFIED denotes missing confirmation. Only VERIFIED permits completion.
