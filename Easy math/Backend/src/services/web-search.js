import { config } from "../config.js";

export class WebSearchError extends Error {
  constructor(message, status = 503) {
    super(message);
    this.status = status;
  }
}

function agySearchFallback(query, reason) {
  return {
    query,
    checkedAt: new Date().toISOString(),
    status: "no_results",
    sources: [],
    useAgyBuiltin: true,
    fallbackReason: reason,
  };
}

export async function searchSolutionEvidence(problem, draftSolution) {
  const query = `${problem} ${draftSolution.finalAnswer}`.replace(/\s+/g, " ").trim().slice(0, 400);
  const canFallbackToAgy = config.cloudProvider === "agy-cli";

  if (!config.tavilyApiKey) {
    if (canFallbackToAgy) return agySearchFallback(query, "TAVILY_API_KEY is not set.");
    return {
      query,
      checkedAt: new Date().toISOString(),
      status: "no_results",
      sources: [],
      useAgyBuiltin: false,
    };
  }

  let response;
  try {
    response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.tavilyApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: 5,
        include_answer: false,
        include_raw_content: false,
      }),
      signal: AbortSignal.timeout(config.webSearchTimeoutMs),
    });
  } catch (error) {
    const reason = error?.name === "TimeoutError" || error?.name === "AbortError"
      ? "Online verification search timed out."
      : "Could not reach the online search service.";
    if (canFallbackToAgy) {
      console.warn(`Tavily failed (${reason}); falling back to AGY built-in search.`);
      return agySearchFallback(query, reason);
    }
    throw new WebSearchError(reason, error?.name === "TimeoutError" || error?.name === "AbortError" ? 504 : 502);
  }

  if (!response.ok) {
    const reason = `Online search failed with status ${response.status}.`;
    if (canFallbackToAgy) {
      console.warn(`Tavily returned ${response.status}; falling back to AGY built-in search.`);
      return agySearchFallback(query, reason);
    }
    throw new WebSearchError(reason, 502);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    const reason = "Online search returned an invalid response.";
    if (canFallbackToAgy) {
      console.warn("Tavily returned invalid JSON; falling back to AGY built-in search.");
      return agySearchFallback(query, reason);
    }
    throw new WebSearchError(reason, 502);
  }

  const sources = Array.isArray(payload.results)
    ? payload.results
      .filter((item) => typeof item?.url === "string" && item.url.startsWith("https://"))
      .slice(0, 5)
      .map((item) => ({
        title: typeof item.title === "string" ? item.title.slice(0, 240) : "Search result",
        url: item.url,
        snippet: typeof item.content === "string" ? item.content.slice(0, 1_200) : "",
      }))
    : [];

  return {
    query,
    checkedAt: new Date().toISOString(),
    status: sources.length ? "searched" : "no_results",
    sources,
  };
}
