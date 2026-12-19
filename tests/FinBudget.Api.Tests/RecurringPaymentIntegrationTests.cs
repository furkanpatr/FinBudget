using FinBudget.Api.Services;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Npgsql;

namespace FinBudget.Api.Tests;

public class RecurringPaymentIntegrationTests
{
    [Fact]
    public async Task SubscriptionWorker_OnlyActiveAutomaticPlans_ExactlyOnce()
    {
        await using var factory = new CustomWebApplicationFactory();
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue(
            "Bearer", await TestAuthHelper.RegisterAndLoginAsync(client));
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow, "Europe/Istanbul"));
        const string path = "/api/recurring-payments";
        async Task<int> Create(string name, bool automatic, DateOnly day)
        {
            var response = await client.PostAsJsonAsync(path, new {
                categoryId = 1, paymentMethodId = 1, name, amount = 19.99m, frequency = "monthly",
                nextDueDate = day, importanceLevel = "medium", automatic
            });
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        }
        await Create("Manual", false, today);
        await Create("Future", true, today.AddDays(1));
        var id = await Create("Paused", true, today);
        (await client.PatchAsJsonAsync($"{path}/{id}/status", new {isActive=false})).EnsureSuccessStatusCode();
        await Create("Music", true, today);
        await Create("Internet", true, today);
        var worker = new SubscriptionWorker(factory.Services.GetRequiredService<IConfiguration>(),
            NullLogger<SubscriptionWorker>.Instance);
        await Task.WhenAll(worker.RunOnceAsync(),worker.RunOnceAsync());
        await worker.RunOnceAsync();
        var rows = await client.GetFromJsonAsync<JsonElement[]>("/api/future-payments");
        Assert.Equal(new[] {"Internet","Music"},rows!.Select(p=>p.GetProperty("name").GetString()).Order());
        Assert.All(rows!, p=>{
            Assert.Equal(19.99m,p.GetProperty("amount").GetDecimal());
            Assert.Equal("pending",p.GetProperty("status").GetString());
        });
        (await client.PatchAsJsonAsync($"{path}/{id}/status", new {isActive=true})).EnsureSuccessStatusCode();
        await worker.RunOnceAsync();
        Assert.Equal(3,(await client.GetFromJsonAsync<JsonElement[]>("/api/future-payments"))!.Length);
    }

    [Fact]
    public async Task ProcessDue_WithDueRecurringPayment_CreatesFuturePayment()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var recurringRequest = new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Test Recurring Payment",
            amount = 500,
            frequency = "monthly",
            nextDueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-2)),
            importanceLevel = "medium",
            description = "Integration test"
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/recurring-payments",
            recurringRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var processResponse = await client.PostAsync(
            "/api/recurring-payments/process-due",
            null
        );

        Assert.Equal(
            HttpStatusCode.OK,
            processResponse.StatusCode
        );

        var json =
            await processResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(
            1,
            json.GetProperty("createdCount").GetInt32()
        );

        var secondProcessResponse = await client.PostAsync(
            "/api/recurring-payments/process-due", null);
        Assert.Equal(HttpStatusCode.OK, secondProcessResponse.StatusCode);
        var secondJson =
            await secondProcessResponse.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(0, secondJson.GetProperty("createdCount").GetInt32());
    }

    [Fact]
    public async Task ProcessDue_WhenOccurrenceAlreadyExists_ReturnsCreatedCountZero()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var dueDate =
            DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-2));

        var recurringRequest = new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Duplicate Test",
            amount = 500,
            frequency = "monthly",
            nextDueDate = dueDate,
            importanceLevel = "medium",
            description = "Duplicate prevention test"
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/recurring-payments",
            recurringRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var created = await createResponse.Content.ReadFromJsonAsync<JsonElement>();
        var recurringId = created.GetProperty("id").GetInt32();

        // Mevcut ödemenin üzerine yazılıp yazılmadığını görebilmek için farklı değerler kullanıyoruz.
        var postponedDate = dueDate.AddDays(4);
        await using var connection = await PaymentTestDatabase.OpenAsync(factory);
        await using var seedCommand = new NpgsqlCommand("""
            INSERT INTO public.future_payments
                (user_id, category_id, amount, planned_date, original_due_date,
                 status, importance_level, payment_method_id, recurring_payment_id)
            SELECT user_id, category_id, 321.45, @postponedDate, next_due_date,
                   'paid', 'high', payment_method_id, id
            FROM public.recurring_payments
            WHERE id = @recurringId AND is_active AND next_due_date = @dueDate
              AND next_due_date <= CURRENT_DATE
            RETURNING id;
            """, connection);
        seedCommand.Parameters.AddWithValue("recurringId", recurringId);
        seedCommand.Parameters.AddWithValue("dueDate", dueDate);
        seedCommand.Parameters.AddWithValue("postponedDate", postponedDate);
        var occurrenceId = Assert.IsType<int>(await seedCommand.ExecuteScalarAsync());

        var processResponse = await client.PostAsync(
            "/api/recurring-payments/process-due",
            null
        );

        Assert.Equal(HttpStatusCode.OK, processResponse.StatusCode);
        var processJson =
            await processResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(
            0,
            processJson.GetProperty("createdCount").GetInt32()
        );

        // Tarihin ilerlemesi, vadesi gelen planın gerçekten işlendiğini gösterir.
        var parentResponse = await client.GetAsync("/api/recurring-payments");
        Assert.Equal(HttpStatusCode.OK, parentResponse.StatusCode);
        var parents = await parentResponse.Content.ReadFromJsonAsync<JsonElement>();
        var parent = Assert.Single(parents.EnumerateArray(),
            payment => payment.GetProperty("id").GetInt32() == recurringId);
        Assert.True(parent.GetProperty("isActive").GetBoolean());
        Assert.Equal(dueDate.AddMonths(1).ToString("yyyy-MM-dd"),
            parent.GetProperty("nextDueDate").GetString());

        await using var occurrenceCommand = new NpgsqlCommand("""
            SELECT f.id, f.original_due_date, f.planned_date, f.amount, f.status,
                   f.importance_level, f.category_id, f.payment_method_id,
                   f.user_id = r.user_id
            FROM public.future_payments f
            JOIN public.recurring_payments r ON r.id = f.recurring_payment_id
            WHERE f.recurring_payment_id = @recurringId;
            """, connection);
        occurrenceCommand.Parameters.AddWithValue("recurringId", recurringId);
        await using var reader = await occurrenceCommand.ExecuteReaderAsync();
        Assert.True(await reader.ReadAsync());
        Assert.Equal(occurrenceId, reader.GetInt32(0));
        Assert.Equal(dueDate, reader.GetFieldValue<DateOnly>(1));
        Assert.Equal(postponedDate, reader.GetFieldValue<DateOnly>(2));
        Assert.Equal(321.45m, reader.GetDecimal(3));
        Assert.Equal("paid", reader.GetString(4));
        Assert.Equal("high", reader.GetString(5));
        Assert.Equal(1, reader.GetInt32(6));
        Assert.Equal(1, reader.GetInt32(7));
        Assert.True(reader.GetBoolean(8));
        Assert.False(await reader.ReadAsync());
    }

    [Fact]
    public async Task ProcessDue_WithInactiveRecurringPayment_ReturnsCreatedCountZero()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var recurringRequest = new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Inactive Recurring Payment",
            amount = 500,
            frequency = "monthly",
            nextDueDate = DateOnly.FromDateTime(DateTime.Today.AddDays(-1)),
            importanceLevel = "medium",
            description = "Inactive recurring test"
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/recurring-payments",
            recurringRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var recurringPaymentId =
            createJson.GetProperty("id").GetInt32();

        var statusRequest = new
        {
            isActive = false
        };

        var statusResponse = await client.PatchAsJsonAsync(
            $"/api/recurring-payments/{recurringPaymentId}/status",
            statusRequest
        );

        Assert.Equal(
            HttpStatusCode.OK,
            statusResponse.StatusCode
        );

        var processResponse = await client.PostAsync(
            "/api/recurring-payments/process-due",
            null
        );

        Assert.Equal(
            HttpStatusCode.OK,
            processResponse.StatusCode
        );

        var json =
            await processResponse.Content.ReadFromJsonAsync<JsonElement>();

        Assert.Equal(
            0,
            json.GetProperty("createdCount").GetInt32()
        );
    }

    [Fact]
    public async Task DeleteRecurringPayment_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var recurringRequest = new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "User Scoped Recurring",
            amount = 500,
            frequency = "monthly",
            nextDueDate = DateOnly.FromDateTime(DateTime.Today.AddDays(5)),
            importanceLevel = "medium",
            description = "User scoping test"
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/recurring-payments",
            recurringRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var recurringPaymentId =
            createJson.GetProperty("id").GetInt32();

        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var response = await client.DeleteAsync(
            $"/api/recurring-payments/{recurringPaymentId}"
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

    [Fact]
    public async Task UpdateRecurringPaymentStatus_BelongingToAnotherUser_ReturnsNotFound()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var userAToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userAToken);

        var recurringRequest = new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Status Scope Test",
            amount = 500,
            frequency = "monthly",
            nextDueDate = DateOnly.FromDateTime(DateTime.Today.AddDays(5)),
            importanceLevel = "medium",
            description = "Status user-scoping test"
        };

        var createResponse = await client.PostAsJsonAsync(
            "/api/recurring-payments",
            recurringRequest
        );

        Assert.Equal(
            HttpStatusCode.Created,
            createResponse.StatusCode
        );

        var createJson =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var recurringPaymentId =
            createJson.GetProperty("id").GetInt32();

        var userBToken =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", userBToken);

        var statusRequest = new
        {
            isActive = false
        };

        var response = await client.PatchAsJsonAsync(
            $"/api/recurring-payments/{recurringPaymentId}/status",
            statusRequest
        );

        Assert.Equal(
            HttpStatusCode.NotFound,
            response.StatusCode
        );
    }

    [Fact]
    public async Task ProcessDue_MonthEnd_PreservesOriginalDay()
    {
        await using var factory =
            new CustomWebApplicationFactory();

        var client = factory.CreateClient();

        var token =
            await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await client.PostAsJsonAsync(
            "/api/recurring-payments",
            new
            {
                categoryId = 1,
                paymentMethodId = 1,
                name = "Month End Test",
                amount = 500,
                frequency = "monthly",
                nextDueDate = new DateOnly(2025, 1, 31),
                importanceLevel = "medium",
                description = "Month end date test"
            });

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var created =
            await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = created.GetProperty("id").GetInt32();

        for (int i = 0; i < 2; i++)
        {
            var response = await client.PostAsync(
                "/api/recurring-payments/process-due", null);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        var getResponse =
            await client.GetAsync("/api/recurring-payments");

        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);

        var payments =
            await getResponse.Content.ReadFromJsonAsync<JsonElement>();

        var payment = payments.EnumerateArray()
            .First(p => p.GetProperty("id").GetInt32() == id);

        Assert.Equal(
            "2025-03-31",
            payment.GetProperty("nextDueDate").GetString());
    }

    [Fact]
    public async Task ProcessDue_LeapYear_PreservesFebruary29()
    {
        await using var factory = new CustomWebApplicationFactory();
        var client = factory.CreateClient();

        var token = await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
        new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await client.PostAsJsonAsync(
        "/api/recurring-payments",
        new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Leap Year Test",
            amount = 500,
            frequency = "yearly",
            nextDueDate = new DateOnly(2020, 2, 29),
            importanceLevel = "medium",
            description = "Leap year date test"
        });

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var created =
        await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = created.GetProperty("id").GetInt32();

        for (int i = 0; i < 4; i++)
        {
            var response = await client.PostAsync(
            "/api/recurring-payments/process-due", null);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        var getResponse =
        await client.GetAsync("/api/recurring-payments");

        var payments =
        await getResponse.Content.ReadFromJsonAsync<JsonElement>();

        var payment = payments.EnumerateArray()
        .First(p => p.GetProperty("id").GetInt32() == id);

        Assert.Equal(
        "2024-02-29",
        payment.GetProperty("nextDueDate").GetString());
    }

    [Fact]
    public async Task ProcessDue_Day30_PreservesOriginalDay()
    {
        await using var factory = new CustomWebApplicationFactory();
        var client = factory.CreateClient();

        var token = await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
        new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await client.PostAsJsonAsync(
        "/api/recurring-payments",
        new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Day 30 Test",
            amount = 500,
            frequency = "monthly",
            nextDueDate = new DateOnly(2025, 1, 30),
            importanceLevel = "medium",
            description = "Monthly day 30 test"
        });

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var created =
        await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = created.GetProperty("id").GetInt32();

        for (int i = 0; i < 2; i++)
        {
            var response = await client.PostAsync(
            "/api/recurring-payments/process-due", null);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        var getResponse =
        await client.GetAsync("/api/recurring-payments");

        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);

        var payments =
        await getResponse.Content.ReadFromJsonAsync<JsonElement>();

        var payment = payments.EnumerateArray()
        .First(p => p.GetProperty("id").GetInt32() == id);

        Assert.Equal(
        "2025-03-30",
        payment.GetProperty("nextDueDate").GetString());
    }

    [Fact]
    public async Task ProcessDue_Day29_PreservesOriginalDay()
    {
        await using var factory = new CustomWebApplicationFactory();
        var client = factory.CreateClient();

        var token = await TestAuthHelper.RegisterAndLoginAsync(client);

        client.DefaultRequestHeaders.Authorization =
        new AuthenticationHeaderValue("Bearer", token);

        var createResponse = await client.PostAsJsonAsync(
        "/api/recurring-payments",
        new
        {
            categoryId = 1,
            paymentMethodId = 1,
            name = "Day 29 Test",
            amount = 500,
            frequency = "monthly",
            nextDueDate = new DateOnly(2025, 1, 29),
            importanceLevel = "medium",
            description = "Monthly day 29 test"
        });

        Assert.Equal(HttpStatusCode.Created, createResponse.StatusCode);

        var created =
        await createResponse.Content.ReadFromJsonAsync<JsonElement>();

        var id = created.GetProperty("id").GetInt32();

        for (int i = 0; i < 2; i++)
        {
            var response = await client.PostAsync(
            "/api/recurring-payments/process-due", null);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        }

        var getResponse =
        await client.GetAsync("/api/recurring-payments");

        Assert.Equal(HttpStatusCode.OK, getResponse.StatusCode);

        var payments =
        await getResponse.Content.ReadFromJsonAsync<JsonElement>();

        var payment = payments.EnumerateArray()
        .First(p => p.GetProperty("id").GetInt32() == id);

        Assert.Equal(
        "2025-03-29",
        payment.GetProperty("nextDueDate").GetString());
    }

}
