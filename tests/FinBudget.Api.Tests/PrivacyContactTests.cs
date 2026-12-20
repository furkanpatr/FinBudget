using FinBudget.Api.Middleware;

namespace FinBudget.Api.Tests;

public class PrivacyContactTests
{
    [Fact]
    public void RendersOnlyTheConfiguredAddressAndEscapesLinkParameters()
    {
        var page = PrivacyContact.Render("before<!--privacy-contact-->after", "privacy+help@example.invalid");
        Assert.Contains("href=\"mailto:privacy%2Bhelp@example.invalid\"", page);
        Assert.Contains(">privacy+help@example.invalid</a>", page);
        Assert.DoesNotContain("<!--privacy-contact-->", page);
        Assert.Contains("henüz tanımlanmadı",page);
    }

    [Fact]
    public void OperatorDetailsAreTextNotMarkup()
    {
        var page=PrivacyContact.Render("<!--privacy-contact-->","privacy@example.invalid","A & B","<script>test</script>");
        Assert.Contains("A &amp; B",page);
        Assert.DoesNotContain("<script>",page);
        Assert.DoesNotContain("henüz tanımlanmadı",page);
    }

    [Theory]
    [InlineData("Name <privacy@example.invalid>")]
    [InlineData("privacy@example.invalid\r\nBcc:other@example.invalid")]
    [InlineData("privacy@example.invalid?bcc=other")]
    [InlineData("invalid")]
    public void RejectsInvalidAddressesWithoutEchoingInput(string address)
    {
        var error = Assert.Throws<InvalidOperationException>(() => PrivacyContact.Render("<!--privacy-contact-->", address));
        Assert.DoesNotContain(address, error.Message);
    }
}
