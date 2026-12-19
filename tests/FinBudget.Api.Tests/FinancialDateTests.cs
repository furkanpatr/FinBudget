using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using FinBudget.Api.Helpers;

namespace FinBudget.Api.Tests;

public class FinancialDateTests
{
    [Theory]
    [InlineData("0001-12-31", 1, false)]
    [InlineData("0002-01-01", 1, true)]
    [InlineData("9989-01-31", 120, true)]
    [InlineData("9989-02-28", 120, false)]
    [InlineData("9998-12-31", 1, true)]
    [InlineData("9998-12-31", 2, false)]
    [InlineData("9999-01-01", 1, false)]
    public void LastInstallmentMustFitThePanel(string date,int parts,bool valid) =>
        Assert.Equal(valid,FinancialDate.Fits(DateOnly.ParseExact(date,"yyyy-MM-dd"),parts));

    [Fact]
    public async Task InvalidDatesAreRejectedBeforeCreatingOrChangingRecords()
    {
        await using var app = new CustomWebApplicationFactory();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer",await TestAuthHelper.RegisterAndLoginAsync(client));
        const string date="9999-01-01";
        static async Task Bad(Task<HttpResponseMessage> task) =>
            Assert.Equal(HttpStatusCode.BadRequest,(await task).StatusCode);
        var income=new {incomeCategoryId=1,amount=20m,date};
        var expense=new {categoryId=1,paymentMethodId=3,amount=20m,place="Test",date="9998-12-31",installmentCount=2};
        var recurring=new {categoryId=1,paymentMethodId=1,amount=20m,name="Test",frequency="monthly",importanceLevel="medium",nextDueDate=date};
        await Bad(client.PostAsJsonAsync("/api/incomes",income));
        await Bad(client.PutAsJsonAsync("/api/incomes/1",income));
        await Bad(client.PostAsJsonAsync("/api/expenses",expense));
        await Bad(client.PutAsJsonAsync("/api/expenses/1",expense));
        await Bad(client.PostAsJsonAsync("/api/recurring-payments",recurring));
        await Bad(client.PutAsJsonAsync("/api/recurring-payments/1",recurring));
        await Bad(client.PostAsJsonAsync("/api/future-payments",new {categoryId=1,paymentMethodId=1,amount=20m,importanceLevel="medium"}));
        await Bad(client.PatchAsJsonAsync("/api/future-payments/1/postpone",new {newPlannedDate=date}));
        await Bad(client.PatchAsJsonAsync("/api/future-payments/1/pay",new {date}));
    }

    [Fact]
    public async Task ConcurrentSubscriptionRetryCreatesOneDuePayment()
    {
        await using var app = new CustomWebApplicationFactory();
        using var client = app.CreateClient();
        client.DefaultRequestHeaders.Authorization = new("Bearer",await TestAuthHelper.RegisterAndLoginAsync(client));
        client.DefaultRequestHeaders.Add("Idempotency-Key", Guid.NewGuid().ToString());
        var today=DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeBySystemTimeZoneId(DateTime.UtcNow,"Europe/Istanbul"));
        var body=new {categoryId=1,paymentMethodId=1,amount=20.01m,name="Test",frequency="monthly",importanceLevel="medium",nextDueDate=today,automatic=true};
        const string path="/api/recurring-payments";
        foreach(var result in await Task.WhenAll(client.PostAsJsonAsync(path,body),client.PostAsJsonAsync(path,body)))
            Assert.Equal(HttpStatusCode.Created,result.StatusCode);
        Assert.Single((await client.GetFromJsonAsync<JsonElement[]>(path))!);
        client.DefaultRequestHeaders.Remove("Idempotency-Key");
        (await client.PostAsync(path+"/process-due?automaticOnly=true",null)).EnsureSuccessStatusCode();
        (await client.PostAsync(path+"/process-due?automaticOnly=true",null)).EnsureSuccessStatusCode();
        var payment=Assert.Single((await client.GetFromJsonAsync<JsonElement[]>("/api/future-payments"))!);
        Assert.Equal(20.01m,payment.GetProperty("amount").GetDecimal());
    }
}
