Review a committed PR diff using agentic-pdlc-framework/skills/ai-pr-review.md.
Arguments: $ARGUMENTS (base ref, optional head ref defaulting to HEAD, optional --live).
Use the actual target branch if known, otherwise ask for the base. Pass refs as
quoted data. Default to mock. Follow the skill's data-sharing rules before live
review. Return the report path and verdict without pushing or opening a PR.
