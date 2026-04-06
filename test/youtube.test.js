import test from "node:test";
import assert from "node:assert/strict";
import { extractTranscript } from "../src/index.js";

test("extracts YouTube transcript via youtubei", async () => {
  const html =
    '<!doctype html><html><head><title>Study Session - YouTube</title>' +
    '<meta property="og:title" content="Study Session">' +
    '<meta name="description" content="Episode summary" />' +
    '<script>ytcfg.set({"INNERTUBE_API_KEY":"TEST_KEY","INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"1.0"}}});</script>' +
    '<script>var ytInitialPlayerResponse = {"getTranscriptEndpoint":{"params":"TEST_PARAMS"}};</script>' +
    "</head><body></body></html>";

  const fetchImpl = async (url, init) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target.startsWith("https://www.youtube.com/watch")) {
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (target.includes("youtubei/v1/get_transcript")) {
      const body = JSON.parse(init.body);
      assert.equal(body.params, "TEST_PARAMS");
      return Response.json({
        actions: [
          {
            updateEngagementPanelAction: {
              content: {
                transcriptRenderer: {
                  content: {
                    transcriptSearchPanelRenderer: {
                      body: {
                        transcriptSegmentListRenderer: {
                          initialSegments: [
                            {
                              transcriptSegmentRenderer: {
                                startMs: "0",
                                durationMs: "1400",
                                snippet: {
                                  runs: [{ text: "Host: Hello everyone." }],
                                },
                              },
                            },
                            {
                              transcriptSegmentRenderer: {
                                startMs: "1400",
                                durationMs: "1600",
                                snippet: {
                                  runs: [{ text: "Guest: Glad to be here." }],
                                },
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch target: ${target}`);
  };

  const result = await extractTranscript("https://www.youtube.com/watch?v=abcdefghijk", {
    fetchImpl,
  });

  assert.equal(result.platform, "youtube");
  assert.equal(result.title, "Study Session");
  assert.equal(result.diagnostics.strategy, "youtubei");
  assert.equal(result.speakers.join(","), "Host,Guest");
  assert.equal(result.segments[0].speaker, "Host");
  assert.equal(result.segments[0].text, "Hello everyone.");
  assert.equal(result.segments[1].speaker, "Guest");
  assert.equal(result.transcript, "Host: Hello everyone.\nGuest: Glad to be here.");
});

test("falls back to YouTube caption tracks", async () => {
  const html =
    '<!doctype html><html><head><title>Fallback Video - YouTube</title>' +
    '<script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://example.com/captions?lang=en","languageCode":"en"}]}}};</script>' +
    "</head><body></body></html>";

  const fetchImpl = async (url) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target.startsWith("https://www.youtube.com/watch")) {
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (target.startsWith("https://example.com/captions")) {
      return Response.json({
        events: [
          { tStartMs: 0, dDurationMs: 1200, segs: [{ utf8: "Opening line" }] },
          { tStartMs: 1300, dDurationMs: 1500, segs: [{ utf8: "Next line" }] },
        ],
      });
    }
    throw new Error(`Unexpected fetch target: ${target}`);
  };

  const result = await extractTranscript("https://www.youtube.com/watch?v=abcdefghijk", {
    fetchImpl,
  });

  assert.equal(result.diagnostics.strategy, "captionTracks");
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].text, "Opening line");
  assert.equal(result.transcript, "Opening line\nNext line");
});
