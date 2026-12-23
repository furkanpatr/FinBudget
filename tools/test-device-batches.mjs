import assert from 'node:assert/strict';

// Run in the disposable offline profile. Preserve batches created by the PDF tests.
export async function testDeviceBatches(run,wait,opened) {
    const read=path=>run(`api('${path}','GET',null,new AbortController().signal)`);
    const batches=await read('document-batches');
    const transfers=await read('internal-transfers');
    const totals=()=>run(`api('dashboard?month='+current,'GET',null,new AbortController().signal)
        .then(d=>[d.income,d.categories.reduce((sum,c)=>sum+Math.round(c.amount*100),0)])`);
    const before=await totals();
    await run(`api('document-expenses','POST',{documentId:'a'.repeat(64),rows:[
        {row:1,rowId:'b'.repeat(64),sourceId:'c'.repeat(64),internal:true,income:false,
            place:'Deneme iç transfer',date:today,amount:501.09}
    ]},new AbortController().signal)`);
    assert.deepEqual(await totals(),before);
    const [latest]=await read('document-batches');
    assert.equal(latest.internalCount,1);
    await run("document.querySelector('[data-target=settings]').click()");
    await wait("!!$('internalTransfers')");
    const open=async id=>{
        await run(`$('${id}').click()`);
        await wait("flow.open && !session.busy");
        assert.equal(await run("$('flowError').textContent"),'');
        assert.equal(await run("flow.scrollWidth<=flow.clientWidth+1"),true);
    };
    await open('internalTransfers');
    assert.equal(await run("workspace.textContent.includes('Deneme iç transfer') && workspace.textContent.includes(money(501.09))"),true);
    await run("$('flowClose').click()");
    await open('documentBatches');
    const begin=async()=>{
        assert.equal(await run(`workspace.querySelector('article h3').textContent.includes('#${latest.id} ·')`),true);
        await run("workspace.querySelector('article button').click()");
        await wait("!session.busy && !!$('confirmBatchUndo')");
        assert.equal(await run("workspace.querySelector('ol').textContent.includes('Deneme iç transfer')"),true);
        assert.equal(await run("document.activeElement.textContent"),'Vazgeç');
        assert.equal(await run("workspace.textContent.includes('1 kayıt silinecek')"),true);
    };
    await begin();
    await run("document.activeElement.click()");
    await wait("!session.busy && !!workspace.querySelector('article button')");
    assert.equal((await read('internal-transfers')).length,transfers.length+1);
    await begin();
    await run("$('confirmBatchUndo').click()");
    await wait("!flow.open || !session.busy");
    assert.equal(await run("$('flowError').textContent"),'');
    await opened();
    assert.deepEqual(await read('internal-transfers'),transfers);
    assert.deepEqual(await read('document-batches'),batches);
    assert.deepEqual(await totals(),before);
    await run("document.querySelector('[data-target=panel]').click()");
    await wait("!$('overview').hidden");
    console.log('PASS offline internal transfer, unchanged totals, undo cancellation and single-batch removal');
}
