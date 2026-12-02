using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Shipit.Data;
using Shipit.Data.Entities;
using Shipit.Engine;
using Shipit.Ssh;

namespace Shipit.Api;

internal static class RunEndpoints
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(300);
    private static readonly TimeSpan Heartbeat = TimeSpan.FromSeconds(15);
    private const int PageSize = 500;

    internal static async Task<(bool Ok, IReadOnlySet<StepName>? SkipSteps, string? GitBranch, IReadOnlySet<int>? SkipTasks, IResult? ErrorResult)> TryParseTriggerRequestAsync(
        HttpRequest http,
        bool isJob,
        CancellationToken ct)
    {
        TriggerRunRequest? body = null;
        if (http.ContentLength != 0 && !string.IsNullOrWhiteSpace(http.ContentType))
        {
            using var reader = new StreamReader(http.Body, leaveOpen: true);
            var raw = await reader.ReadToEndAsync(ct);
            if (!string.IsNullOrWhiteSpace(raw))
            {
                try
                {
                    body = JsonSerializer.Deserialize<TriggerRunRequest>(raw, Json);
                }
                catch (JsonException)
                {
                    return (false, null, null, null, Problems.BadRequest("Invalid request body", "Request body must be valid JSON."));
                }
            }
        }

        if (!SkipStepsValidator.TryParse(body?.SkipSteps, isJob, out var parsed, out var error))
        {
            var fieldErrors = new Dictionary<string, string[]> { ["skipSteps"] = [error!] };
            return (false, null, null, null, Problems.BadRequest("Invalid skipSteps", error!, fieldErrors));
        }

        string? gitBranch = null;
        if (!string.IsNullOrWhiteSpace(body?.GitBranch))
        {
            gitBranch = body.GitBranch.Trim();
            try
            {
                RemoteCommandBuilder.ValidateBranch(gitBranch);
            }
            catch (ArgumentException ex)
            {
                var fieldErrors = new Dictionary<string, string[]> { ["gitBranch"] = [ex.Message] };
                return (false, null, null, null, Problems.BadRequest("Invalid gitBranch", ex.Message, fieldErrors));
            }
        }

        IReadOnlySet<int>? skipTasks = null;
        if (body?.SkipTasks is { Count: > 0 } rawSkipTasks)
        {
            if (!isJob)
            {
                const string msg = "skipTasks is only supported for job runs.";
                var fieldErrors = new Dictionary<string, string[]> { ["skipTasks"] = [msg] };
                return (false, null, null, null, Problems.BadRequest("Invalid skipTasks", msg, fieldErrors));
            }

            var set = new HashSet<int>();
            foreach (var pos in rawSkipTasks)
            {
                if (pos < 0)
                {
                    var msg = $"Task position {pos} cannot be negative.";
                    var fieldErrors = new Dictionary<string, string[]> { ["skipTasks"] = [msg] };
                    return (false, null, null, null, Problems.BadRequest("Invalid skipTasks", msg, fieldErrors));
                }

                set.Add(pos);
            }

            skipTasks = set;
        }

        return (true, parsed, gitBranch, skipTasks, null);
    }

    public static void MapRuns(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/pipelines/{id:long}/runs", async (long id, HttpRequest http, IRunCoordinator coordinator, CancellationToken ct) =>
        {
            var (ok, skipSteps, gitBranch, _, badRequest) = await TryParseTriggerRequestAsync(http, isJob: false, ct);
            if (!ok)
            {
                return badRequest!;
            }

            try
            {
                var run = await coordinator.TriggerAsync(id, ct, skipSteps, gitBranch);
                return Results.Json(run.ToDto(), statusCode: StatusCodes.Status202Accepted);
            }
            catch (PipelineNotFoundException)
            {
                return Results.NotFound();
            }
            catch (RunConflictException)
            {
                return Problems.Conflict("Pipeline already has an active run", "Wait for the current run to finish.");
            }
        });

        app.MapGet("/api/runs", async (
            long? pipelineId,
            long? jobId,
            string? kind,
            string? status,
            string? q,
            int? page,
            int? pageSize,
            int? limit,
            HttpContext http,
            ShipitDbContext db,
            CancellationToken ct) =>
        {
            var errors = new FieldErrors();
            bool? isJobKind = null;
            if (!string.IsNullOrWhiteSpace(kind))
            {
                switch (kind.Trim().ToLowerInvariant())
                {
                    case "pipeline":
                        isJobKind = false;
                        break;
                    case "job":
                        isJobKind = true;
                        break;
                    default:
                        errors.Add("kind", "Loại run không hợp lệ. Giá trị hợp lệ: pipeline, job.");
                        break;
                }
            }

            RunStatus? parsedStatus = null;
            if (!string.IsNullOrWhiteSpace(status))
            {
                switch (status.Trim().ToLowerInvariant())
                {
                    case "queued":
                        parsedStatus = RunStatus.Queued;
                        break;
                    case "running":
                        parsedStatus = RunStatus.Running;
                        break;
                    case "success":
                        parsedStatus = RunStatus.Success;
                        break;
                    case "failed":
                        parsedStatus = RunStatus.Failed;
                        break;
                    case "cancelled":
                        parsedStatus = RunStatus.Cancelled;
                        break;
                    default:
                        errors.Add("status", "Trạng thái run không hợp lệ. Giá trị hợp lệ: queued, running, success, failed, cancelled.");
                        break;
                }
            }

            if (errors.Any)
            {
                return errors.ToResult();
            }

            var query = db.Runs.AsNoTracking();
            if (pipelineId is not null)
            {
                query = query.Where(r => r.PipelineId == pipelineId);
            }
            if (jobId is not null)
            {
                query = query.Where(r => r.JobId == jobId);
            }
            if (isJobKind is true)
            {
                query = query.Where(r => r.JobId != null);
            }
            else if (isJobKind is false)
            {
                query = query.Where(r => r.PipelineId != null);
            }
            if (parsedStatus is not null)
            {
                query = query.Where(r => r.Status == parsedStatus.Value);
            }
            if (!string.IsNullOrWhiteSpace(q))
            {
                query = SearchHelpers.FilterRunsByQuery(query, q);
            }

            var totalCount = await query.CountAsync(ct);
            http.Response.Headers["X-Total-Count"] = totalCount.ToString();

            var ordered = query.OrderByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id);
            List<Run> runs;
            if (page is not null)
            {
                var pageNumber = Math.Max(1, page.Value);
                var size = Math.Clamp(pageSize ?? 20, 1, 100);
                runs = await ordered.Skip((pageNumber - 1) * size).Take(size).ToListAsync(ct);
            }
            else
            {
                var take = Math.Clamp(limit ?? 50, 1, 200);
                runs = await ordered.Take(take).ToListAsync(ct);
            }

            return Results.Ok(runs.Select(r => r.ToDto()));
        });

        app.MapGet("/api/runs/{id:long}", async (long id, ShipitDbContext db, CancellationToken ct) =>
        {
            var run = await db.Runs.AsNoTracking()
                .Include(r => r.Steps)
                .Include(r => r.Tasks)
                .FirstOrDefaultAsync(r => r.Id == id, ct);
            return run is null ? Results.NotFound() : Results.Ok(run.ToDetailDto());
        });

        app.MapGet("/api/runs/{id:long}/logs", async (long id, long? after, HttpContext http, IDbContextFactory<ShipitDbContext> dbFactory) =>
        {
            var ct = http.RequestAborted;
            await using (var db = await dbFactory.CreateDbContextAsync(ct))
            {
                if (!await db.Runs.AnyAsync(r => r.Id == id, ct))
                {
                    return Results.NotFound();
                }
            }

            var cursor = after ?? LastEventId(http) ?? 0;
            if (!http.Request.Headers.Accept.Any(a => a is not null && a.Contains("text/event-stream", StringComparison.OrdinalIgnoreCase)))
            {
                await using var db = await dbFactory.CreateDbContextAsync(ct);
                var lines = await db.RunLogs.AsNoTracking()
                    .Where(l => l.RunId == id && l.Id > cursor)
                    .OrderBy(l => l.Id)
                    .ToListAsync(ct);
                return Results.Ok(lines.Select(l => l.ToDto()));
            }

            await StreamAsync(http, dbFactory, id, cursor);
            return Results.Empty;
        });

        app.MapPost("/api/runs/{id:long}/cancel", async (long id, IRunCoordinator coordinator, CancellationToken ct) =>
        {
            var (status, run) = await coordinator.CancelAsync(id, ct);
            return status switch
            {
                CancelResult.Accepted => Results.Json(run!.ToDto(), statusCode: StatusCodes.Status202Accepted),
                CancelResult.NotFound => Results.NotFound(),
                CancelResult.AlreadyFinished => Problems.Conflict("Run has already finished", "Only queued or running runs can be cancelled."),
                _ => Results.StatusCode(StatusCodes.Status500InternalServerError),
            };
        });
    }

    private static long? LastEventId(HttpContext http) =>
        long.TryParse(http.Request.Headers["Last-Event-ID"].FirstOrDefault(), out var value) ? value : null;

    /// <summary>
    /// Server-Sent Events: one <c>log</c> event per stored line, then one <c>end</c> event once the run is final.
    /// The engine makes a run final only after its last line is stored, so "final status, then an empty read" is the end.
    /// </summary>
    private static async Task StreamAsync(HttpContext http, IDbContextFactory<ShipitDbContext> dbFactory, long runId, long cursor)
    {
        var ct = http.RequestAborted;
        http.Response.StatusCode = StatusCodes.Status200OK;
        http.Response.ContentType = "text/event-stream";
        http.Response.Headers.CacheControl = "no-cache";
        http.Response.Headers["X-Accel-Buffering"] = "no"; // keep proxies from buffering the stream
        await http.Response.Body.FlushAsync(ct);

        var lastWrite = DateTime.UtcNow;
        try
        {
            while (!ct.IsCancellationRequested)
            {
                RunStatus status;
                List<RunLog> lines;
                await using (var db = await dbFactory.CreateDbContextAsync(ct))
                {
                    // Read the status first: if it is final, every line is already stored and the read below sees them all.
                    status = await db.Runs.AsNoTracking().Where(r => r.Id == runId).Select(r => r.Status).FirstAsync(ct);
                    lines = await db.RunLogs.AsNoTracking()
                        .Where(l => l.RunId == runId && l.Id > cursor)
                        .OrderBy(l => l.Id)
                        .Take(PageSize)
                        .ToListAsync(ct);
                }

                foreach (var line in lines)
                {
                    await WriteEventAsync(http, "log", JsonSerializer.Serialize(line.ToDto(), Json), line.Id, ct);
                    cursor = line.Id;
                }

                if (lines.Count > 0)
                {
                    lastWrite = DateTime.UtcNow;
                    if (lines.Count == PageSize)
                    {
                        continue; // more waiting
                    }
                }

                if (lines.Count == 0 && status is RunStatus.Success or RunStatus.Failed or RunStatus.Cancelled)
                {
                    await WriteEventAsync(http, "end", JsonSerializer.Serialize(new { status = Wire.Of(status) }, Json), null, ct);
                    return;
                }

                if (DateTime.UtcNow - lastWrite >= Heartbeat)
                {
                    await http.Response.WriteAsync(": ping\n\n", ct);
                    await http.Response.Body.FlushAsync(ct);
                    lastWrite = DateTime.UtcNow;
                }

                await Task.Delay(PollInterval, ct);
            }
        }
        catch (OperationCanceledException)
        {
            // Client went away.
        }
    }

    private static async Task WriteEventAsync(HttpContext http, string name, string data, long? id, CancellationToken ct)
    {
        var text = (id is null ? string.Empty : $"id: {id}\n") + $"event: {name}\ndata: {data}\n\n";
        await http.Response.WriteAsync(text, ct);
        await http.Response.Body.FlushAsync(ct);
    }
}
