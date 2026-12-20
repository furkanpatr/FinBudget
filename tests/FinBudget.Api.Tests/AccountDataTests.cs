using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FinBudget.Api.Services;
using Microsoft.Extensions.DependencyInjection;

namespace FinBudget.Api.Tests;

public class AccountDataTests
{
    [Fact]
    public async Task ExportAndDeletion_ArePrivateAndRequireFreshConfirmation()
    {
        await using var factory=new CustomWebApplicationFactory();
        using var client=factory.CreateClient();
        using var other=factory.CreateClient();
        using var anonymous=factory.CreateClient();
        const string export="/api/account/export", delete="/api/account/delete";
        var input=new { password=TestAuthHelper.TestPassword,confirmationText="SİL" };
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsJsonAsync(delete,input)).StatusCode);
        client.DefaultRequestHeaders.Authorization=new("Bearer",await TestAuthHelper.RegisterAndLoginAsync(client));
        other.DefaultRequestHeaders.Authorization=new("Bearer",await TestAuthHelper.RegisterAndLoginAsync(other));
        (await other.PostAsJsonAsync("/api/accounts",new {name="Private account"})).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/accounts",new {name="Mine"})).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/cards",new {name="Card"})).EnsureSuccessStatusCode();
        foreach(var (date,amount) in new[]{("2025-02-01",123.45m),("2026-04-30",200m)})
            (await client.PostAsJsonAsync("/api/incomes",new {date,amount,incomeCategoryId=1})).EnsureSuccessStatusCode();
        const string goal="/api/savings-goals/2026-04-01";
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PutAsJsonAsync(goal,new {amount=1.001m})).StatusCode);
        foreach(var amount in new[]{100m,123.45m,123.45m})
            (await client.PutAsJsonAsync(goal,new {amount})).EnsureSuccessStatusCode();
        (await other.DeleteAsync(goal)).EnsureSuccessStatusCode();
        const string dashboard="/api/dashboard?month=2026-04-01";
        Assert.Equal(123.45m,(await client.GetFromJsonAsync<JsonElement>(dashboard)).GetProperty("savingsGoal").GetDecimal());
        Assert.Equal(JsonValueKind.Null,(await other.GetFromJsonAsync<JsonElement>(dashboard)).GetProperty("savingsGoal").ValueKind);
        var plan=await client.PostAsJsonAsync("/api/future-payments",new {plannedDate="2025-04-01",amount=34.56m,
            categoryId=1,paymentMethodId=1,importanceLevel="medium"});
        int planId=(await plan.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        (await client.PatchAsJsonAsync($"/api/future-payments/{planId}/pay",new {date="2025-04-01"})).EnsureSuccessStatusCode();
        const string endpoint="https://web.push.apple.com/Q-synthetic-only-account-data";
        (await client.PostAsJsonAsync("/api/push/enable",new {endpoint})).EnsureSuccessStatusCode();
        var devices=factory.Services.GetRequiredService<PushDevices>();
        Assert.True(devices.Snapshot().ContainsKey(endpoint));
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync(delete,new {password="incorrect",input.confirmationText})).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync(delete,new {input.password})).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest,(await client.PostAsJsonAsync(export,new {password="incorrect"})).StatusCode);
        var file=await client.PostAsJsonAsync(export,input);
        file.EnsureSuccessStatusCode();
        Assert.True(file.Headers.CacheControl?.NoStore);
        var text=await file.Content.ReadAsStringAsync();
        foreach(var secret in new[]{"password_hash","recovery_hash","document_hash","email_lookup","profile_data",endpoint,"Private account"})
            Assert.DoesNotContain(secret,text);
        var data=JsonSerializer.Deserialize<JsonElement>(text);
        Assert.Contains("@",data.GetProperty("profile").GetProperty("email").GetString());
        Assert.Equal(123.45m,Assert.Single(data.GetProperty("savingsGoals").EnumerateArray()).GetProperty("amount").GetDecimal());
        Assert.Equal(323.45m,data.GetProperty("incomes").EnumerateArray().Sum(i=>i.GetProperty("amount").GetDecimal()));
        Assert.Equal(34.56m,data.GetProperty("expenses")[0].GetProperty("amount").GetDecimal());
        Assert.Equal(planId,data.GetProperty("paymentExpenses")[0].GetProperty("future_payment_id").GetInt32());
        Assert.Equal("paid",data.GetProperty("history")[0].GetProperty("action").GetString());
        Assert.Equal(HttpStatusCode.NoContent,(await client.PostAsJsonAsync(delete,input)).StatusCode);
        Assert.False(devices.Snapshot().ContainsKey(endpoint));
        Assert.Equal(HttpStatusCode.TooManyRequests,(await client.PostAsJsonAsync(delete,input)).StatusCode);
        anonymous.DefaultRequestHeaders.Authorization=client.DefaultRequestHeaders.Authorization;
        Assert.Equal(HttpStatusCode.Unauthorized,(await anonymous.PostAsJsonAsync(delete,input)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized,(await client.GetAsync("/api/incomes")).StatusCode);
        Assert.Contains("Private account",await other.GetStringAsync("/api/accounts"));
    }
}
